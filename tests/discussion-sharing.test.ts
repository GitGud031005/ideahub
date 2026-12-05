import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash,randomUUID} from "node:crypto";
import {StateIdeaRepository,type IdeaRepository} from "../src/server/repository";
import {MemoryStore} from "../src/server/stores";
import {PostgresIdeaRepository} from "../src/server/postgres-repository";
import {embeddedPool} from "./helpers/postgres";
import type {StoredAttachment} from "../src/server/attachment-record";
import {CloudinaryDiscussionFiles,readDiscussionFile} from "../src/server/discussion-uploads";
import {sharedContent,sharedLinks} from "../src/lib/shared-content";
import {createCommentSchema} from "../src/lib/validation";
import {handleApi} from "../src/server/api";
import {AuthService,MemoryAuthStore} from "../src/server/auth";
import { commentStream } from "../src/server/comment-stream";
import { commentHighlightSource } from "../src/lib/idea-highlights";
import {SESSION_COOKIE} from "../src/server/session";

for (const mode of ["memory", "postgres"] as const) test(`${mode}: block messages support 10,000 words and owner deletion preserves replies`, async () => {
  const db = mode === "postgres" ? await embeddedPool() : null;
  const repo = db ? new PostgresIdeaRepository(db.pool) : new StateIdeaRepository(new MemoryStore());
  const auth = new AuthService(new MemoryAuthStore());
  const { user: author } = await auth.google({ subject: "long-author", name: "Tác giả", avatarUrl: null });
  const { user: reader } = await auth.google({ subject: "long-reader", name: "Bạn", avatarUrl: null });
  const { token: authorToken } = await auth.issueSession(author, null);
  const { token: readerToken } = await auth.issueSession(reader, null);
  try {
    const room = await repo.createIdea(author, { title: "Tin nhắn dài", description: "Kiểm thử", tags: [] });
    await repo.joinIdea(room.id, reader.id, reader);
    const file: StoredAttachment = {
      id: randomUUID(), ideaId: room.id, ownerId: author.id, assetId: "private-asset",
      name: "notes.txt", mime: "text/plain", size: 10, kind: "file", url: "/file",
      commentId: null, createdAt: new Date().toISOString(),
    };
    await repo.saveAttachment(file);
    const call = (tail: string, body: unknown, token = authorToken, origin = "https://ideahub.test") => handleApi(
      new Request(`https://ideahub.test/api/ideas/${room.id}/${tail}`, {
        method: "POST", headers: { "content-type": "application/json", origin, cookie: `${SESSION_COOKIE}=${token}` },
        body: JSON.stringify(body),
      }), ["ideas", room.id, ...tail.split("/")], repo, auth,
    );
    const prefix = "tiếng ".repeat(9_999);
    const text = prefix + "@Bạn";
    const mentions = [{ userId: reader.id, name: reader.name, start: prefix.length, end: text.length }];
    const sent = await call("comments", { text, mentions, attachmentIds: [file.id] });
    assert.equal(sent.status, 201);
    const original = await sent.json();
    assert.equal(original.text, text);
    assert.deepEqual(original.mentions, mentions);
    const editedText = text.replace("tiếng", "việt");
    const shiftedMentions = mentions.map(mention => ({ ...mention, start: mention.start - 1, end: mention.end - 1 }));
    const edited = await call(`comments/${original.id}/edit`, { text: editedText, mentions: shiftedMentions, revision: 0 });
    assert.equal(edited.status, 200);
    assert.equal((await edited.json()).text, editedText);
    assert.equal((await call("comments", { text: text + " thêm" })).status, 422);
    assert.equal((await call(`comments/${original.id}/edit`, { text: text + " thêm", revision: 1 })).status, 422);

    const reply = await repo.createComment(room.id, reader, { text: "Đã đọc", parentId: original.id });
    await repo.pinComment(room.id, original.id, author.id, true);
    const endpoint = `comments/${original.id}/delete`;
    assert.equal((await call(endpoint, {}, "")).status, 401);
    assert.equal((await call(endpoint, {}, readerToken)).status, 403);
    assert.equal((await call(endpoint, {}, authorToken, "https://elsewhere.test")).status, 403);
    assert.equal((await repo.unreadCounts(reader.id))[room.id], 1);
    const removed = await call(endpoint, {});
    assert.equal(removed.status, 200);
    const tombstone = await removed.json();
    assert(tombstone.deletedAt);
    assert.equal(tombstone.text, "");
    assert.equal(tombstone.pinnedAt ?? null, null);
    assert.equal(tombstone.attachments?.length ?? 0, 0);
    assert.deepEqual(tombstone.mentions, []);
    const repeated = await call(endpoint, {});
    assert.equal((await repeated.json()).deletedAt, tombstone.deletedAt);
    assert.equal((await repo.getCommentContext(room.id, reply.id)).find(comment => comment.id === original.id)?.deletedAt, tombstone.deletedAt);
    assert.equal((await repo.getIdea(room.id, reader.id)).commentCount, 1);
    await assert.rejects(repo.getCommentContext(room.id, original.id), { code: "NOT_FOUND" });
    assert.equal((await repo.listComments(room.id)).items.find(comment => comment.id === reply.id)?.parentId, original.id);
    assert.deepEqual(await repo.unreadCommentIds(room.id, reader.id), []);
    assert.equal((await repo.searchComments(room.id, reader.id, "việt", "", 0)).total, 0);
    assert.equal((await repo.listNotifications(reader.id, false, 0)).items.length, 0);
    await assert.rejects(repo.getAttachment(room.id, file.id, author.id), { code: "NOT_FOUND" });
    await assert.rejects(repo.editComment(room.id, original.id, author, { text: "Khôi phục", revision: tombstone.revision }), { code: "COMMENT_DELETED" });
    await assert.rejects(repo.createComment(room.id, reader, { text: "Trả lời", parentId: original.id }), { code: "COMMENT_DELETED" });
  } finally {
    await db?.close();
  }
});

for(const mode of ["memory","postgres"] as const)test(`${mode}: attachment ownership/binding and pin changes preserve retries, privacy and unread counts`,async()=>{
  const db=mode==="postgres"?await embeddedPool():null;
  const repo:IdeaRepository=db?new PostgresIdeaRepository(db.pool):new StateIdeaRepository(new MemoryStore());
  const a={id:"share-a",name:"A",initial:"A"},b={id:"share-b",name:"B",initial:"B"};
  try{
    const room=await repo.createIdea(a,{title:"Shared files",description:"Test",category:"Khác",tags:[]});
    const other=await repo.createIdea(a,{title:"Other room",description:"Test",category:"Khác",tags:[]});
    await repo.joinIdea(room.id,b.id);
    const receipt:StoredAttachment={id:randomUUID(),ideaId:room.id,ownerId:a.id,name:"notes.txt",mime:"text/plain",size:10,kind:"file",assetId:"server-only-asset",url:`/api/ideas/${room.id}/attachments/test`,commentId:null,createdAt:new Date().toISOString()};
    await repo.saveAttachment(receipt);
    assert.equal((await repo.getAttachment(room.id,receipt.id,a.id)).assetId,receipt.assetId);
    await assert.rejects(repo.getAttachment(room.id,receipt.id,b.id),{code:"NOT_FOUND"});
    await assert.rejects(repo.createComment(room.id,b,{text:"Stolen",attachmentIds:[receipt.id]}),{code:"INVALID_ATTACHMENT"});
    await assert.rejects(repo.createComment(other.id,a,{text:"Wrong room",attachmentIds:[receipt.id]}),{code:"INVALID_ATTACHMENT"});
    const input={text:"",clientId:randomUUID(),attachmentIds:[receipt.id]};
    const first=await repo.createComment(room.id,a,input);
    assert.equal(first.attachments?.[0].name,"notes.txt");
    assert(!JSON.stringify(first).includes("server-only-asset"));
    assert.equal((await repo.createComment(room.id,a,input)).id,first.id);
    await assert.rejects(repo.createComment(room.id,a,{...input,clientId:randomUUID()}),{code:"INVALID_ATTACHMENT"});
    await assert.rejects(repo.createComment(room.id,a,{...input,attachmentIds:[]}),/./);
    assert.equal((await repo.getAttachment(room.id,receipt.id,b.id)).commentId,first.id);
    const before=await repo.getActivity(room.id),unread=await repo.unreadCounts(b.id);
    await assert.rejects(repo.pinComment(room.id,first.id,"outsider",true),{code:"NOT_JOINED"});
    await assert.rejects(repo.pinComment(other.id,first.id,a.id,true),{code:"NOT_FOUND"});
    await repo.pinComment(room.id,first.id,b.id,true);
    const after=await repo.getActivity(room.id);assert.notEqual(after.version,before.version);assert.equal(after.commentCount,before.commentCount);
    assert.deepEqual(await repo.unreadCounts(b.id),unread);
    assert((await repo.listComments(room.id)).items[0].pinnedAt);
    await repo.pinComment(room.id,first.id,b.id,true);assert.deepEqual(await repo.getActivity(room.id),after);
    await repo.pinComment(room.id,first.id,a.id,false);assert(!(await repo.listComments(room.id)).items[0].pinnedAt);
  }finally{await db?.close();}
});

for (const mode of ["memory", "postgres"] as const) test(mode + ": highlights are shared and any member can remove them", async () => {
  const db = mode === "postgres" ? await embeddedPool() : null;
  const repo = db ? new PostgresIdeaRepository(db.pool) : new StateIdeaRepository(new MemoryStore());
  const viewer = db ? new PostgresIdeaRepository(db.pool) : repo;
  if (db) {
    await db.pool.query("ALTER TABLE public.ideas DROP COLUMN highlights");
    await db.pool.query("DROP TABLE ideahub_private.highlight_imports");
  }
  const auth = new AuthService(new MemoryAuthStore());
  try {
    const { user: first } = await auth.google({ subject: "marker-first", name: "An", avatarUrl: null });
    const { user: second } = await auth.google({ subject: "marker-second", name: "Bình", avatarUrl: null });
    const { token: firstToken } = await auth.issueSession(first, null);
    const { token: secondToken } = await auth.issueSession(second, null);
    const room = await repo.createIdea(first, { title: "Bàn về sản phẩm", description: "Dấu chung", tags: [] });
    const msg = await repo.createComment(room.id, first, { text: "Tin cần tô đậm" });
    const source = commentHighlightSource(msg.id, msg.revision);
    const call = (token: string, body?: unknown, origin = "https://ideahub.test") => handleApi(
      new Request("https://ideahub.test/api/ideas/" + room.id + "/highlights", {
        method: body ? "POST" : "GET",
        headers: { "content-type": "application/json", origin, cookie: SESSION_COOKIE + "=" + token },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }), ["ideas", room.id, "highlights"], viewer, auth,
    );
    const add = { action: "add", ranges: [{ source, start: 0, end: 3 }] };
    assert.equal((await call("", add)).status, 401);
    assert.equal((await call(secondToken, add)).status, 403);
    assert.equal((await call(firstToken, add, "https://different.test")).status, 403);
    assert.equal((await call(firstToken, { ...add, ranges: [{ ...add.ranges[0], end: 150 }] })).status, 409);
    await repo.joinIdea(room.id, second.id, second);
    const initial = await viewer.getActivity(room.id);
    const stream = commentStream(new Request("https://ideahub.test"), initial, () => viewer.getActivity(room.id), { interval: 5, duration: 4000 });
    const events = stream.body!.getReader();
    const decoder = new TextDecoder();
    const next = async () => {
      let result = "";
      while (!result.includes("comments-changed")) {
        const frame = await events.read();
        if (frame.done) throw new Error("Missing shared change event");
        result += decoder.decode(frame.value);
      }
    };
    try {
      await next();
      const replies = await Promise.all([
        call(firstToken, add),
        call(secondToken, { action: "add", ranges: [{ source, start: 4, end: 7 }] }),
      ]);
      assert(replies.every(res => res.status === 200));
      await next();
      assert.deepEqual(await (await call(secondToken)).json(), { [source]: [{ start: 0, end: 3 }, { start: 4, end: 7 }] });
      assert.equal((await call(secondToken, { ...add, action: "remove" })).status, 200);
      assert.deepEqual(await (await call(firstToken)).json(), { [source]: [{ start: 4, end: 7 }] });
      const oldMark = { action: "import", ranges: [
        { source: "title", start: 0, end: 3 },
        { source, start: 40, end: 45 },
      ] };
      assert.equal((await call(firstToken, oldMark)).status, 200);
      assert.deepEqual((await viewer.listHighlights(room.id)).title, [{ start: 0, end: 3 }]);
      assert.equal((await call(secondToken, { action: "remove", ranges: [oldMark.ranges[0]] })).status, 200);
      // Retrying a batch after a lost acknowledgement, even with a different batch shape, cannot restore the deleted mark.
      assert.equal((await call(firstToken, { ...oldMark, ranges: [oldMark.ranges[0]] })).status, 200);
      assert.equal((await viewer.listHighlights(room.id)).title, undefined);
      const edited = await repo.editComment(room.id, msg.id, first, { text: "Nội dung mới", mentions: [], revision: 0 });
      assert.equal((await call(firstToken, add)).status, 409);
      assert.deepEqual(await viewer.listHighlights(room.id), {});
      assert.equal((await call(firstToken, { action: "add", ranges: [{ source: commentHighlightSource(msg.id, edited.revision), start: 0, end: 3 }] })).status, 200);
      await repo.deleteComment(room.id, msg.id, first.id);
      assert.deepEqual(await viewer.listHighlights(room.id), {});
    } finally { await events.cancel(); }
  } finally { await db?.close(); }
});

function requestFile(name:string,contents:BlobPart,type="text/plain"){
  const form=new FormData();form.set("file",new Blob([contents],{type}),name);
  return new Request("https://ideahub.test/api/files",{method:"POST",body:form});
}
test("large block messages are paginated without truncating or skipping messages", async () => {
  const repo = new StateIdeaRepository(new MemoryStore());
  const author = { id: "long-pages", name: "A", initial: "A" };
  const room = await repo.createIdea(author, { title: "Tin nhắn dài", description: "Phân trang", tags: [] });
  const text = "abcdefghijklmnopqrstuvwxy ".repeat(9_999) + "cuối";
  const supported = text.slice(0, 245_000);
  const written = [];
  for (let i = 0; i < 14; i++) written.push(await repo.createComment(room.id, author, { text: supported }));
  const first = await repo.listComments(room.id);
  assert(first.nextCursor);
  assert(Buffer.byteLength(JSON.stringify(first)) < 3_100_000);
  const second = await repo.listComments(room.id, first.nextCursor);
  assert.equal(second.nextCursor, null);
  const items = [...first.items, ...second.items];
  assert.equal(items.length, written.length);
  assert.deepEqual(new Set(items.map(item => item.id)), new Set(written.map(item => item.id)));
  assert(items.every(item => item.text === supported));
});
test("uploads validate bytes, type, size and multipart shape; signed private delivery never exposes credentials",async()=>{
  const file=await readDiscussionFile(requestFile("notes.txt","Meeting notes"));assert.equal(file.kind,"file");
  for(const [name,bytes,type] of [["script.svg","<svg/>","image/svg+xml"],["fake.png","not a PNG","image/png"],["bad.txt",new Uint8Array([0,255]),"text/plain"]] as const)await assert.rejects(readDiscussionFile(requestFile(name,bytes,type)),{code:"FILE_TYPE"});
  await assert.rejects(readDiscussionFile(requestFile("large.txt","x".repeat(3*1024*1024+1))),{code:"FILE_SIZE"});
  let uploadCalls=0,downloadCalls=0;
  const provider=new CloudinaryDiscussionFiles({cloud:"unit-test",key:"test-key",secret:"test-secret"},async(url,init)=>{
    if(String(url).endsWith("/raw/upload")){
      uploadCalls++;const body=init!.body as FormData;
      assert.equal(body.get("type"),"authenticated");assert.equal(body.get("overwrite"),"false");
      assert.match(String(body.get("public_id")),/\.txt$/);
      const keys=["overwrite","public_id","timestamp","type"];
      assert.equal(body.get("signature"),createHash("sha256").update(keys.map(k=>`${k}=${body.get(k)}`).join('&')+"test-secret").digest("hex"));
      return Response.json({public_id:body.get("public_id"),asset_id:"test-asset",resource_type:"raw",type:"authenticated"});
    }
    downloadCalls++;const u=new URL(String(url));assert(u.pathname.endsWith("/asset/download"));assert.equal(u.searchParams.get("asset_id"),"test-asset");assert(Number(u.searchParams.get("expires_at"))>Date.now()/1000);assert.equal(init?.redirect,"error");
    return new Response("Meeting notes");
  });
  assert.equal(await provider.upload(file),"test-asset");
  const response=await provider.download({id:"x",ideaId:"r",ownerId:"u",assetId:"test-asset",name:"notes.txt",mime:"text/plain",size:13,kind:"file",url:"/api/file",commentId:"c",createdAt:new Date().toISOString()},false);
  assert.equal(response.headers.get("content-type"),"text/plain");assert.match(response.headers.get("content-disposition")!,/^attachment/);assert.match(response.headers.get("cache-control")!,/no-store/);assert.equal(await response.text(),"Meeting notes");assert.equal(uploadCalls,1);assert.equal(downloadCalls,1);
  const broken=new CloudinaryDiscussionFiles({cloud:"unit-test",key:"test-key",secret:"test-secret"},async()=>{throw Error("secret-provider-details");});
  await assert.rejects(broken.upload(file),e=>e instanceof Error&&!e.message.includes("secret-provider"));
});

test("sharing APIs require session/membership and same-origin; clients cannot assign attachment metadata",async()=>{
  const auth=new AuthService(new MemoryAuthStore()),repo=new StateIdeaRepository(new MemoryStore());
  const {user}=await auth.google({subject:"sharing-api",name:"Reader",avatarUrl:null});const {token}=await auth.issueSession(user,null);
  const room=await repo.createIdea(user,{title:"API sharing",description:"Test",category:"Khác",tags:[]});
  const comment=await repo.createComment(room.id,user,{text:"Pin this"});
  const call=(tail:string,body:unknown,session=token,origin="https://ideahub.test")=>handleApi(new Request(`https://ideahub.test/api/ideas/${room.id}/${tail}`,{method:"POST",headers:{"content-type":"application/json",origin,cookie:`${SESSION_COOKIE}=${session}`},body:JSON.stringify(body)}),["ideas",room.id,...tail.split('/')],repo,auth);
  assert.equal((await call(`comments/${comment.id}/pin`,{pinned:true},"")).status,401);
  assert.equal((await call(`comments/${comment.id}/pin`,{pinned:true},token,"https://evil.test")).status,403);
  assert.equal((await call(`comments/${comment.id}/pin`,{pinned:true,userId:"other"})).status,422);
  assert.equal((await call(`comments/${comment.id}/pin`,{pinned:true})).status,200);
  assert.equal((await call("comments",{text:"File",attachments:[{url:"https://evil.test"}]})).status,422);
  const anon=await handleApi(new Request(`https://ideahub.test/api/ideas/${room.id}/attachments/any`),["ideas",room.id,"attachments","any"],repo,auth);assert.equal(anon.status,401);
});

test("shared links use only HTTP(S), exclude credentials, preserve deduped source messages, and empty posts require files",()=>{
  assert.deepEqual(sharedLinks("https://example.com/a, https://example.com/a javascript:alert(1) https://user:pass@example.com/x"),["https://example.com/a"]);
  assert(!createCommentSchema.safeParse({text:"  "}).success);
  assert(createCommentSchema.safeParse({text:"",attachmentIds:[randomUUID()]}).success);
  assert(!createCommentSchema.safeParse({text:"",attachmentIds:["fake"]}).success);
  const c={id:"c",ideaId:"r",parentId:null,author:{id:"a",name:"A",initial:"A"},text:"https://example.com",createdAt:new Date().toISOString(),pinnedAt:new Date().toISOString()};
  const content=sharedContent([c]);assert.equal(content.links[0].comment.id,"c");assert.equal(content.pins[0].id,"c");
});

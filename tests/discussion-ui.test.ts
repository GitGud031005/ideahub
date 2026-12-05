import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCommentForest } from "../src/lib/format";
import { avatarCrop } from "../src/lib/avatar-crop";
import { commentTables } from "../src/lib/comment-tables";
import { visibleComments } from "../src/lib/visible-comments";
import { importLegacyHighlights, legacyHighlightKey } from "../src/lib/legacy-highlights";
import { addHighlight } from "../src/lib/idea-highlights";
import { mergeComments, type PendingComment } from "../src/lib/comment-outbox";
import type { Comment } from "../src/lib/domain";

test("highlight ranges merge overlaps and keep adjacent marks independent", () => {
  const ranges = [{ start: 4, end: 8 }, { start: 10, end: 16 }];
  assert.deepEqual(addHighlight(ranges, { start: 6, end: 12 }), [{ start: 4, end: 16 }]);
  assert.deepEqual(addHighlight(ranges, { start: 0, end: 4 }), [{ start: 0, end: 4 }, ...ranges]);
});

test("legacy import reads only the current account and guest keys, preserving data until acknowledgement", async () => {
  const own = legacyHighlightKey("my-user", "my-idea");
  const guest = legacyHighlightKey(null, "my-idea");
  const other = legacyHighlightKey("other-user", "my-idea");
  const values = new Map([
    [own, '{"title":[{"start":0,"end":5},{"start":-1,"end":3}]}'],
    [guest, '{"description":[{"start":2,"end":5}]}'],
    [other, '{"title":[{"start":1,"end":3}]}'],
  ]);
  const storage = { getItem: (key: string) => values.get(key) ?? null, removeItem: (key: string) => { values.delete(key); } };
  const signal = new AbortController().signal;
  await assert.rejects(importLegacyHighlights(storage, "my-idea", "my-user", async () => { throw Error("offline"); }, signal), /offline/);
  assert.equal(values.size, 3);
  const imported: string[] = [];
  assert.equal(await importLegacyHighlights(storage, "my-idea", "my-user", async ranges => {
    imported.push(...ranges.map(range => range.source + ":" + range.start));
  }, signal), true);
  assert.deepEqual(imported, ["title:0", "description:2"]);
  assert.deepEqual([...values.keys()], [other]);
});

test("highlights span plain text, mentions and links without changing text offsets", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { HighlightableText } = await import("../src/components/comment-text");
  const { HighlightRanges } = await import("../src/components/idea-highlights");
  const text = "Hi 👋 @An xem https://example.com nhé";
  const mentionAt = text.indexOf("@An"), start = text.indexOf("👋"), end = text.indexOf("example") + 7;
  const html = renderToStaticMarkup(createElement(HighlightRanges.Provider, { value: { message: [{ start, end }] } },
    createElement(HighlightableText, { text, source: "message", comment: true, mentions: [{ userId: "a", name: "An", start: mentionAt, end: mentionAt + 3 }] })));
  assert.equal(html.replace(/<[^>]+>/g, ""), text);
  assert.equal((html.match(/<mark\b/g) ?? []).length, 4);
  assert.equal((html.match(/tabindex="0"/g) ?? []).length, 2);
  assert.match(html, /class="ih-mention"[^>]*><mark[^>]*>@An<\/mark>/);
  assert.match(html, /data-highlight-href="https:\/\/example\.com\/"/);
});

test("pasted TSV renders between prose sections with headers, mentions, links and unchanged highlight offsets", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { HighlightableText } = await import("../src/components/comment-text");
  const { HighlightRanges } = await import("../src/components/idea-highlights");
  const header = "Bảng\tMột dòng đại diện cho\tCác trường và ý nghĩa";
  const text = "2. Đọc 20 bảng\r\nA. Chi nhánh\r\n\r\n" + header +
    "\r\nbranch\tMột chi nhánh\t@An kiểm tra https://example.com\r\nloan_ref\tMột khoản vay\tMã khoản vay\r\n" +
    "\r\n \r\nB. Đối soát\r\n" + header + "\r\nfield\tMột phần ruộng";
  const start = text.indexOf("\tMột chi nhánh");
  const end = text.indexOf(" chi nhánh", start);
  const mention = text.indexOf("@An");
  const html = renderToStaticMarkup(createElement(HighlightRanges.Provider, { value: { message: [{ start, end }] } },
    createElement(HighlightableText, { comment: true, text, source: "message",
      mentions: [{ userId: "an", name: "An", start: mention, end: mention + 3 }] })));
  assert.equal(commentTables("Dòng có\t một tab").length, 0);
  assert.equal(commentTables("Văn bản\nA\tB\tC\nD\tE\tF\tG").length, 0);
  assert.equal((html.match(/<table\b/g) ?? []).length, 2);
  assert.equal((html.match(/<th\b/g) ?? []).length, 6);
  assert.equal((html.match(/<td\b/g) ?? []).length, 9);
  assert.equal(html.replace(/<[^>]+>/g, ""), text);
  assert.match(html, /2\. Đọc 20 bảng\r\nA\. Chi nhánh<\/span><span hidden="">\r\n\r\n<\/span><div class="ih-comment-table-scroll"/);
  assert.match(html, /<\/table><\/div><span hidden="">\r\n \r\n<\/span><span>B\. Đối soát<\/span><span hidden="">\r\n<\/span>/);
  assert.match(html, /<mark[^>]*tabindex="0"[^>]*>Một<\/mark>/);
  assert.match(html, /<strong[^>]*data-user-id="an"[^>]*>@An<\/strong>/);
  assert.match(html, /href="https:\/\/example\.com\/"/);
});

test("deleted comments disappear while replies move to the nearest visible ancestor", () => {
  const createdAt = "2026-12-05";
  const comments = [
    { id: "root", parentId: null, createdAt },
    { id: "deleted", parentId: "root", deletedAt: createdAt, createdAt },
    { id: "deleted-child", parentId: "deleted", deletedAt: createdAt, createdAt },
    { id: "reply", parentId: "deleted-child", createdAt },
    { id: "deleted-root", parentId: null, deletedAt: createdAt, createdAt },
    { id: "promoted", parentId: "deleted-root", createdAt },
  ];
  const tree = buildCommentForest(visibleComments(comments), "old");
  assert.deepEqual(tree.get(null)?.map(comment => comment.id), ["promoted", "root"]);
  assert.deepEqual(tree.get("root")?.map(comment => comment.id), ["reply"]);
  assert.equal(tree.has("deleted"), false);
  assert.equal(comments[3].parentId, "deleted-child");
});

test("sort applies to roots, siblings and nested siblings while preserving parents",()=>{
  const items=[{id:"root",parentId:null,createdAt:"2026-10-01"},{id:"other",parentId:null,createdAt:"2026-10-02"},{id:"a",parentId:"root",createdAt:"2026-10-03"},{id:"b",parentId:"root",createdAt:"2026-10-04"},{id:"c",parentId:"a",createdAt:"2026-10-05"},{id:"d",parentId:"a",createdAt:"2026-10-06"}];
  const old=buildCommentForest(items,"old"),recent=buildCommentForest(items,"new");
  for(const parent of [null,"root","a"]){assert.deepEqual(recent.get(parent)?.map(c=>c.id),old.get(parent)?.map(c=>c.id).reverse());}
  assert.equal(recent.get("a")?.[0].id,"d");assert.equal(recent.get("root")?.[0].id,"b");assert.equal(items[0].id,"root");
});
test("outbox merges out-of-order acknowledgements without losing another pending message",()=>{
  const base:Comment={id:"one",ideaId:"idea",parentId:null,text:"First",author:{id:"me",name:"Me",initial:"M"},createdAt:"2026-10-17"};
  const first:PendingComment={...base,delivery:"sending"},second:PendingComment={...base,id:"two",text:"Second",delivery:"failed"};
  const result=mergeComments([{...base,id:"two",text:"Second"}],[first,second]);
  assert.equal(result.length,2);assert.equal(result.find(c=>c.id==="one")?.delivery,"sending");assert.equal(result.find(c=>c.id==="two")?.delivery,undefined);
  assert.equal(mergeComments([base],[first]).length,1);
});
test("avatar crop remains within portrait and landscape bounds at every pan limit",()=>{
  for(const [w,h] of [[1200,600],[600,1200],[800,800]])for(const zoom of [1,2,4])for(const x of [-2,-1,0,1,2])for(const y of [-2,-1,0,1,2]){
    const crop=avatarCrop(w,h,zoom,{x,y});assert(crop.x>=0&&crop.y>=0);assert(crop.x+crop.side<=w);assert(crop.y+crop.side<=h);assert.equal(crop.side,Math.min(w,h)/zoom);
  }
  assert.deepEqual(avatarCrop(1200,600,1,{x:0,y:0}),{x:300,y:0,side:600});
  assert.deepEqual(avatarCrop(1200,600,2,{x:1,y:-1}),{x:0,y:300,side:300});
  for(const args of [[0,1,1],[1,NaN,1],[1,1,0],[1,1,5]])assert.throws(()=>avatarCrop(args[0],args[1],args[2],{x:0,y:0}));
});

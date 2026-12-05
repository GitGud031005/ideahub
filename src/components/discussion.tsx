"use client";
import headerStyles from "./discussion-header.module.css";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, PanelRightOpen, X, Search, ArrowDown, ArrowDownUp, Bell, BellOff } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, fetchComments } from "@/lib/api-client";
import type { Author, Mention, Attachment, Comment, CommentSort, Idea } from "@/lib/domain";
import { visibleComments } from "@/lib/visible-comments";
import { buildCommentForest, relativeTime } from "@/lib/format";
import { mergeComments } from "@/lib/comment-outbox";
import { useCommentOutbox } from "./use-comment-outbox";
import { useReadComments } from "./use-read-comments";
import { useLiveComments } from "./use-live-comments";
import { CommentEditor } from "./comment-editor";
import { Avatar } from "./avatar";
import { CommentTree } from "./comment-tree";
import { HighlightableText } from "./comment-text";
import { HighlightPen, HighlightRanges, useIdeaHighlights } from "./idea-highlights";
import { useAuth, useSession, useUi } from "./providers";
import {DeleteIdea} from "./delete-idea";
import { IdeaStatusControl } from "./idea-status";
import { Select } from "./select";
import { RecapFiles } from "./recap-files";
import { ErrorState, LoadingState } from "./status";
import { SharedFiles } from "./shared-files";
import { AttachmentViewer } from "./attachment-view";
import {RoomSearch} from "./room-search";
import {NotificationBell} from "./notification-bell";
import { latestEdgeDistance, RoomScrollActivity, restoreRoomScroll, type RoomScrollAnchor } from "@/lib/room-scroll";
import {extendOpenReplies} from "@/lib/live-room-feed";
import {useRoomFeed} from "./use-room-feed";

export function Discussion({ id, requestedComment }: { id: string; requestedComment?: string }) {
  const session = useSession(), { user, requestLogin } = useAuth(), client = useQueryClient(), { sidebarOpen, setSidebarOpen } = useUi();
  const highlightRoot = useRef<HTMLElement>(null);
  const [sort, setSort] = useState<CommentSort>("old"), [target, setTarget] = useState<string | null>(null), [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const reveal = useRef<HTMLButtonElement>(null), close = useRef<HTMLButtonElement>(null), panel = useRef<HTMLElement>(null), joinAttempted = useRef(false);
  const [mobile, setMobile] = useState(false),[selectedImage,setSelectedImage]=useState<Attachment|null>(null);
  const [searchOpen,setSearchOpen]=useState(false),[navigationError,setNavigationError]=useState(""),[navigationLoading,setNavigationLoading]=useState(false);
  const [navigation,setNavigation]=useState<{commentId:string;sequence:number;instant:boolean}|null>(null);
  const navigationSequence=useRef(0),positioning=useRef(false),scrollIdle=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),scrollActivity=useRef(new RoomScrollActivity()),failedTarget=useRef("");
  const anchor=useRef<RoomScrollAnchor|null>(null),searchButton=useRef<HTMLButtonElement>(null);
  const scrollBox = useRef<HTMLElement>(null), followLatest = useRef(true), previousSort = useRef(sort);
  const pendingRootScroll = useRef<string | null>(null);
  const bottomRetry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const programmaticBottom = useRef<number | null>(null);
  const idea = useQuery({ queryKey: ["idea", id], queryFn: ({ signal }) => api<Idea>(`/ideas/${encodeURIComponent(id)}`, { signal }), enabled: !!session.data, refetchInterval: 5000 });
  const liveInterval = useLiveComments(id, user?.id, !!idea.data);
  const highlights = useIdeaHighlights(highlightRoot, id, user?.id, !!idea.data?.joined, liveInterval);
  const comments = useQuery({ queryKey: ["comments", id, user?.id], queryFn: ({ signal }) => fetchComments(id, signal), enabled: !!user && !!idea.data, refetchInterval: liveInterval, refetchOnWindowFocus: "always", refetchOnReconnect: "always" });
  const members=useQuery({queryKey:["room-members",id,user?.id],queryFn:({signal})=>api<Author[]>(`/ideas/${encodeURIComponent(id)}/members`,{signal}),enabled:!!user&&!!idea.data,refetchInterval:30000});
  const settings=useQuery({queryKey:["room-notification-settings",id,user?.id],queryFn:({signal})=>api<{muted:boolean}>(`/ideas/${encodeURIComponent(id)}/notification-settings`,{signal}),enabled:!!user&&!!idea.data?.joined});
  const mute=useMutation({mutationFn:(muted:boolean)=>api<{muted:boolean}>(`/ideas/${encodeURIComponent(id)}/notification-settings`,{method:"POST",body:JSON.stringify({muted})}),onSuccess:result=>{client.setQueryData(["room-notification-settings",id,user?.id],result);client.setQueryData<Idea>(["idea",id],current=>current?{...current,notificationsMuted:result.muted}:current);void client.invalidateQueries({queryKey:["ideas"]});}});
  const visible = useMemo(() => comments.data && visibleComments(comments.data), [comments.data]);
  const knownComments=useRef(new Set<string>());
  useLayoutEffect(()=>{
    if (!visible) return;
    const previous = knownComments.current;
    knownComments.current = new Set(visible.map(comment => comment.id));
    if (previous.size) setExpanded(current => extendOpenReplies(previous, visible, current) as Set<string>);
  }, [visible]);
  const feed = useRoomFeed(visible, user?.id, followLatest, expanded);
  async function editComment(commentId:string,text:string,mentions:Mention[],revision:number){const updated=await api<Comment>(`/ideas/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}/edit`,{method:"POST",body:JSON.stringify({text,mentions,revision})});client.setQueryData<Comment[]>(["comments",id,user?.id],current=>current?.map(c=>c.id===commentId?updated:c));void client.invalidateQueries({queryKey:["room-search",id]});void client.invalidateQueries({queryKey:["notifications"]});return updated;}
  const unreadComments=useReadComments(id,user?.id,!!idea.data?.joined,feed.items,expanded,!mobile||!sidebarOpen);
  async function deleteComment(commentId: string) {
    const updated = await api<Comment>(`/ideas/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}/delete`, { method: "POST", body: "{}" });
    const queryKey = ["comments", id, user?.id];
    await client.cancelQueries({ queryKey });
    client.setQueryData<Comment[]>(queryKey, current => current?.map(comment => comment.id === commentId ? updated : comment));
    for (const key of [queryKey, ["idea-highlights", id, user?.id], ["room-search", id], ["notifications"], ["unread", user?.id], ["unread-comments", id, user?.id]]) {
      void client.invalidateQueries({ queryKey: key });
    }
  }
  const pin=useMutation({
    mutationFn:({commentId,pinned}:{commentId:string;pinned:boolean})=>api(`/ideas/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}/pin`,{method:"POST",body:JSON.stringify({pinned})}),
    onSuccess:(_result,{commentId,pinned})=>{client.setQueryData<Comment[]>(["comments",id,user?.id],current=>current?.map(c=>c.id===commentId&&!c.deletedAt?{...c,pinnedAt:pinned?new Date().toISOString():null}:c));void client.invalidateQueries({queryKey:["comments",id,user?.id]});},
  });
  const join = useMutation({ mutationFn: () => api<Idea>(`/ideas/${encodeURIComponent(id)}/join`, { method: "POST" }), onSuccess: joined => { client.setQueryData(["idea", id], joined); client.invalidateQueries({ queryKey: ["ideas"] }); } });
  useEffect(()=>{document.documentElement.classList.add("ih-room-open");return()=>document.documentElement.classList.remove("ih-room-open");},[]);
  useEffect(() => { joinAttempted.current = false; }, [id, user?.id]);
  useEffect(() => { if (user && idea.data && !idea.data.joined && !joinAttempted.current) { joinAttempted.current = true; join.mutate(); } }, [user, idea.data, join]);
  useEffect(() => {
    const media=window.matchMedia("(max-width: 760px)");
    const change=()=>{setMobile(media.matches);if(media.matches)setSidebarOpen(false);};
    change();media.addEventListener("change",change);return()=>media.removeEventListener("change",change);
  }, [setSidebarOpen]);
  useEffect(() => {
    if (!mobile || !sidebarOpen) return;
    (searchOpen?panel.current?.querySelector<HTMLInputElement>("input"):close.current)?.focus({preventScroll:true});
    const keyboard=(event:KeyboardEvent)=>{
      if(document.querySelector("dialog[open]"))return;
      if(event.target instanceof Element&&event.target.closest("[role=listbox],[role=menu]"))return;
      if(event.key==="Escape"){event.preventDefault();setSidebarOpen(false);setSearchOpen(false);requestAnimationFrame(()=>searchOpen?searchButton.current?.focus():reveal.current?.focus());}
      if(event.key!=="Tab")return;
      const buttons=[...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href],[tabindex="0"]')??[])].filter(el=>el.getClientRects().length>0);
      const first=buttons[0],last=buttons.at(-1);
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
    };
    document.addEventListener("keydown",keyboard);return()=>document.removeEventListener("keydown",keyboard);
  },[mobile,sidebarOpen,searchOpen,setSidebarOpen]);
  const outbox=useCommentOutbox(id,user);
  const sending=outbox.items.filter(c=>c.delivery==="sending").length;
  const status=sending?`Đang gửi ${sending} bình luận`:outbox.items.some(c=>c.delivery==="failed")?"Có bình luận chưa gửi được":"";
  const thread=useMemo(()=>mergeComments(feed.items,outbox.items),[feed.items,outbox.items]);
  const allTree=useMemo(()=>buildCommentForest(mergeComments(visible??[],outbox.items),sort),[visible,outbox.items,sort]);
  const tree=useMemo(()=>buildCommentForest(thread,sort),[thread,sort]);
  const previousThread=useRef<ReadonlySet<string>>(new Set());
  useLayoutEffect(() => { followLatest.current = true; }, [id]);
  useLayoutEffect(() => {
    const box = scrollBox.current,previousIds=previousThread.current;
    previousThread.current=new Set(thread.map(c=>c.id));
    const sentRoot = pendingRootScroll.current;
    const showSentRoot = !!sentRoot && previousThread.current.has(sentRoot);
    if (showSentRoot) pendingRootScroll.current = null;
    if (previousSort.current !== sort) {
      previousSort.current = sort;
      anchor.current = null;
      if (box && !positioning.current) {
        followLatest.current = sort !== "discussed";
        setAwayFromLatest(false);
        if (sort === "old") {
          scrollToBottom(box);
          feed.releaseRoots();
        } else if (box.scrollTop !== 0) box.scrollTop = 0;
      }
      return;
    }
    if(box&&!positioning.current){
      if (sort === "old" && (showSentRoot || !previousIds.size && thread.length > 0)) {
        anchor.current = null;
        followLatest.current = true;
        setAwayFromLatest(false);
        scrollToBottom(box);
        if (showSentRoot) feed.releaseRoots();
        return;
      }
      const moving=scrollActivity.current.active(performance.now());
      // Coordinates within the content exclude the user's own scroll distance.
      if(moving){
        anchor.current=null;
        if (sort === "old" && followLatest.current) maintainBottom(box);
        return;
      }
      const el=anchor.current?document.getElementById(anchor.current.id):null;
      const offset=el?el.getBoundingClientRect().top-box.getBoundingClientRect().top+box.scrollTop:undefined;
      const delta=offset!==undefined&&anchor.current?offset-anchor.current.offset:undefined;
      const anchored=anchor.current?thread.find(c=>`comment-${c.id}`===anchor.current!.id):undefined;
      // A new sibling belongs at the visible anchor in newest-first order.
      // Compensating its insertion would hide it above the pane and trigger an alert.
      const liveSibling=sort==="new"&&!!anchored?.parentId&&thread.some(c=>c.parentId===anchored.parentId&&!previousIds.has(c.id));
      if (sort === "old" && followLatest.current) scrollToBottom(box);
      else restoreRoomScroll(box,false,false,!followLatest.current&&!liveSibling?delta:undefined);
      // Notification navigation can finish while a newest-first sibling arrives.
      // Keep that incoming sibling on screen when the opened target is still visible.
      const opened=requestedComment?thread.find(c=>c.id===requestedComment):undefined;
      const openedElement=opened?document.getElementById(`comment-${opened.id}`):null;
      const bounds=box.getBoundingClientRect(),openedBounds=openedElement?.getBoundingClientRect();
      if(sort==="new"&&opened?.parentId&&openedBounds&&openedBounds.bottom>bounds.top&&openedBounds.top<bounds.bottom&&!box.querySelector(".ih-reply-form:focus-within")){
        const incoming=thread.find(c=>c.parentId===opened.parentId&&!previousIds.has(c.id));
        const rect=incoming?document.getElementById(`comment-${incoming.id}`)?.getBoundingClientRect():null;
        if(rect&&rect.top<bounds.top)box.scrollTop=Math.max(0,box.scrollTop+rect.top-bounds.top-16);
      }
      // Rebase after a content change so later updates cannot apply the same delta twice.
      if(anchor.current&&offset!==undefined)anchor.current.offset=offset;
    }
  }, [thread, sort]);
  const hasMessages = thread.length > 0;
  useLayoutEffect(() => {
    const box = scrollBox.current;
    const list = box?.querySelector(".ih-comment-list");
    if (sort !== "old" || !box || !list) return;
    const observer = new ResizeObserver(() => maintainBottom(box));
    observer.observe(box);
    observer.observe(list);
    return () => {
      observer.disconnect();
      clearTimeout(bottomRetry.current);
      programmaticBottom.current = null;
    };
  }, [hasMessages, sort, user?.id]);
  function submit(text:string,parentId:string|null=null,files:File[]=[],mentions:Mention[]=[]){
    const entry=outbox.enqueue(text,parentId,files,mentions);if(!entry)return;
    if(parentId)setExpanded(current=>{const next=new Set(current),seen=new Set<string>();let parent:string|null=parentId;while(parent&&!seen.has(parent)){seen.add(parent);next.add(parent);parent=thread.find(c=>c.id===parent)?.parentId??null;}return next;});
    if (!parentId && sort === "old") {
      pendingRootScroll.current = entry.id;
      cancelNavigation();
    }
    else if (!parentId) requestAnimationFrame(()=>document.getElementById(`comment-${entry.id}`)?.scrollIntoView({block:"nearest",behavior:"instant"}));
  }
  function toggleSidebar(open: boolean) { setSearchOpen(false);setSidebarOpen(open); requestAnimationFrame(() => (open ? close : reveal).current?.focus({ preventScroll: true })); }
  async function revealComment(commentId:string,instant=false){
    const sequence=++navigationSequence.current;positioning.current=true;followLatest.current=false;anchor.current=null;
    failedTarget.current=commentId;setNavigationError("");setNavigationLoading(true);setNavigation(null);
    if(window.matchMedia("(max-width: 760px)").matches)setSidebarOpen(false);
    try{
      let snapshot=comments.data??[];
      if(!snapshot.some(c=>c.id===commentId)){
        const context=await api<Comment[]>(`/ideas/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}/context`);
        if(sequence!==navigationSequence.current)return;
        await client.cancelQueries({queryKey:["comments",id,user?.id]});
        snapshot=[...new Map([...(client.getQueryData<Comment[]>(["comments",id,user?.id])??[]),...context].map(c=>[c.id,c])).values()];
        client.setQueryData(["comments",id,user?.id],snapshot);
      }
      if(sequence!==navigationSequence.current)return;
      const shown = visibleComments(snapshot);
      if (!shown.some(comment => comment.id === commentId)) throw new ApiError(404, "NOT_FOUND", "Tin nhắn đã bị xóa");
      feed.release(shown);
      setExpanded(current=>{const next=new Set(current),seen=new Set<string>(),byId=new Map(shown.map(c=>[c.id,c]));next.add(commentId);let parent=byId.get(commentId)?.parentId;
        while(parent&&!seen.has(parent)){seen.add(parent);next.add(parent);parent=byId.get(parent)?.parentId;}return next;});
      setNavigation({commentId,sequence,instant});
    }catch(error){if(sequence!==navigationSequence.current)return;positioning.current=false;setNavigationLoading(false);setNavigationError(error instanceof ApiError&&error.status===404?"Tin nhắn này đã bị xóa hoặc không thuộc phòng":"Chưa mở được tin nhắn. Vui lòng thử lại");}
  }
  const revealCommentRef=useRef(revealComment);revealCommentRef.current=revealComment;
  useLayoutEffect(()=>{
    if(!navigation)return;
    if (comments.data?.some(comment => comment.id === navigation.commentId && comment.deletedAt)) {
      cancelNavigation();
      setNavigationError("Tin nhắn đã bị xóa");
      return;
    }
    const box=scrollBox.current,el=document.getElementById(`comment-${navigation.commentId}`);
    if(!box||!el||mobile&&sidebarOpen)return;
    let timer:ReturnType<typeof setTimeout>|undefined,frame=0,observer:ResizeObserver|undefined;
    const finish=()=>{if(navigation.sequence!==navigationSequence.current)return;positioning.current=false;updateLatestPosition(box);anchor.current={id:el.id,offset:el.getBoundingClientRect().top-box.getBoundingClientRect().top+box.scrollTop};setNavigation(null);setNavigationLoading(false);};
    // Two frames allow viewport/composer CSS to settle after a mobile dialog closes.
    frame=requestAnimationFrame(()=>{frame=requestAnimationFrame(()=>{
      if(navigation.sequence!==navigationSequence.current)return;
      const place=(animate:boolean)=>{
        if(navigation.sequence!==navigationSequence.current)return;
        const bounds=box.getBoundingClientRect(),target=el.getBoundingClientRect();
        const top=Math.max(0,Math.min(box.scrollHeight-box.clientHeight,box.scrollTop+target.top-bounds.top-16));
        const smooth=animate&&!navigation.instant&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches&&Math.abs(top-box.scrollTop)<box.clientHeight;
        box.scrollTo({top,behavior:smooth?"smooth":"instant"});
      };
      place(true);el.focus({preventScroll:true});
      el.classList.remove("ih-comment-located");void el.offsetWidth;el.classList.add("ih-comment-located");
      let geometry=`${box.clientHeight}:${el.offsetHeight}:${box.scrollHeight}`;
      observer=new ResizeObserver(()=>{const next=`${box.clientHeight}:${el.offsetHeight}:${box.scrollHeight}`;if(next===geometry)return;geometry=next;place(false);clearTimeout(timer);timer=setTimeout(finish,700);});
      observer.observe(box);observer.observe(el);const list=box.querySelector(".ih-comment-list");if(list)observer.observe(list);
      timer=setTimeout(finish,700);
    });});
    return()=>{cancelAnimationFrame(frame);clearTimeout(timer);observer?.disconnect();};
  },[navigation,thread,expanded,mobile,sidebarOpen,sort,comments.data]);
  useEffect(()=>{const reveal=(event:Event)=>{const detail=(event as CustomEvent<{ideaId:string;commentId:string}>).detail;if(detail?.ideaId===id)void revealCommentRef.current(detail.commentId);};window.addEventListener("ideahub:reveal-comment",reveal);return()=>window.removeEventListener("ideahub:reveal-comment",reveal);},[id]);
  useEffect(()=>{const composer=scrollBox.current?.parentElement?.querySelector<HTMLElement>(".ih-thread-composer");if(!composer)return;const update=()=>composer.parentElement?.style.setProperty("--composer-height",`${composer.getBoundingClientRect().height}px`);const observer=new ResizeObserver(update);observer.observe(composer);update();return()=>observer.disconnect();},[user?.id,!!idea.data]);
  const deepLinkDone=useRef("");
  useEffect(()=>{if(!requestedComment){deepLinkDone.current="";return;}const key=`${id}:${user?.id}:${requestedComment}`;if(!user||!comments.data||deepLinkDone.current===key)return;deepLinkDone.current=key;void revealCommentRef.current(requestedComment,true);},[id,user?.id,requestedComment,comments.data]);
  useEffect(()=>{const handler=(event:MessageEvent)=>{if(event.data?.type!=="CHECK_COMMENT")return;const el=document.getElementById(`comment-${event.data.commentId}`),box=scrollBox.current,a=el?.getBoundingClientRect(),b=box?.getBoundingClientRect();event.ports[0]?.postMessage({visible:!!user&&user.id===event.data.userId&&!document.hidden&&document.hasFocus()&&!!el?.getClientRects().length&&!!a&&!!b&&a.bottom>b.top&&a.top<b.bottom&&!(mobile&&sidebarOpen),userId:user?.id??null});};navigator.serviceWorker?.addEventListener("message",handler);return()=>navigator.serviceWorker?.removeEventListener("message",handler);},[user,mobile,sidebarOpen]);
  function cancelNavigation(){if(!positioning.current)return;navigationSequence.current++;positioning.current=false;setNavigation(null);setNavigationLoading(false);}
  function scrollToBottom(box: HTMLElement) {
    const previous = box.scrollTop;
    restoreRoomScroll(box, false, true);
    if (box.scrollTop !== previous) programmaticBottom.current = box.scrollTop;
  }
  function maintainBottom(box: HTMLElement) {
    clearTimeout(bottomRetry.current);
    if (positioning.current || !followLatest.current || box.querySelector(".ih-reply-form")) return;
    if (scrollActivity.current.active(performance.now())) {
      bottomRetry.current = setTimeout(() => maintainBottom(box), 220);
    } else {
      scrollToBottom(box);
    }
  }
  function updateLatestPosition(box: HTMLElement) {
    const distance = latestEdgeDistance(box, sort);
    followLatest.current = distance < (sort === "old" ? 24 : 96);
    setAwayFromLatest(sort === "old" && !followLatest.current);
    if (sort === "old" && distance <= 1 && feed.queued.some(comment => !comment.parentId)) feed.releaseRoots();
  }
  function jumpToLatest(focus = false) {
    cancelNavigation();
    anchor.current = null;
    followLatest.current = true;
    setAwayFromLatest(false);
    feed.releaseRoots();
    requestAnimationFrame(() => {
      const box = scrollBox.current;
      if (!box || positioning.current) return;
      scrollToBottom(box);
      updateLatestPosition(box);
      if (focus) box.focus({ preventScroll: true });
    });
  }
  function showNewMessages() {
    if (sort === "old" && feed.queued.every(comment => !comment.parentId)) {
      jumpToLatest(true);
      return;
    }
    const first = feed.release();
    if (first) void revealComment(first);
  }
  function toggleReplies(commentId: string) {
    if (!expanded.has(commentId)) feed.releaseBranch(commentId);
    if (sort === "old") followLatest.current = false;
    setExpanded(current => {
      const next = new Set(current);
      if (next.has(commentId)) next.delete(commentId);
      else next.add(commentId);
      return next;
    });
    if (sort === "old") requestAnimationFrame(() => {
      const box = scrollBox.current;
      if (box && !positioning.current) updateLatestPosition(box);
    });
  }
  function captureScrollAnchor(){
    const box=scrollBox.current;
    if(!box||positioning.current||scrollActivity.current.active(performance.now()))return;
    const top=box.getBoundingClientRect().top;
    const el=[...box.querySelectorAll<HTMLElement>("article.ih-comment")].find(el=>el.getBoundingClientRect().bottom>top+5);
    anchor.current=el?{id:el.id,offset:el.getBoundingClientRect().top-top+box.scrollTop}:null;
  }
  function recordScroll(){
    const box=scrollBox.current;if(!box||positioning.current)return;
    const writtenBottom = programmaticBottom.current;
    programmaticBottom.current = null;
    // An automatic jump may emit its scroll event after the composer or message list has resized.
    if (sort === "old" && writtenBottom !== null && Math.abs(box.scrollTop - writtenBottom) < 1) return;
    scrollActivity.current.scroll(performance.now());
    updateLatestPosition(box);
    // Do not measure every article on every animation frame. Capture once at rest.
    clearTimeout(scrollIdle.current);scrollIdle.current=setTimeout(captureScrollAnchor,220);
  }
  useEffect(()=>{
    const box=scrollBox.current;if(!box)return;
    const start=()=>{scrollActivity.current.touchStart(performance.now());clearTimeout(scrollIdle.current);};
    const end=()=>{scrollActivity.current.touchEnd(performance.now());clearTimeout(scrollIdle.current);scrollIdle.current=setTimeout(captureScrollAnchor,220);};
    box.addEventListener("touchstart",start,{passive:true});box.addEventListener("touchend",end,{passive:true});box.addEventListener("touchcancel",end,{passive:true});
    return()=>{box.removeEventListener("touchstart",start);box.removeEventListener("touchend",end);box.removeEventListener("touchcancel",end);clearTimeout(scrollIdle.current);navigationSequence.current++;};
  },[]);
  const error = session.error || idea.error;
  return <HighlightRanges.Provider value={highlights.ranges}>
  <main ref={highlightRoot} className="ih-discussion" aria-labelledby="discussion-title" data-highlighting={highlights.active || undefined}
    onClickCapture={highlights.onClick} onKeyDown={highlights.onKeyDown}>
    <section className={`ih-discussion-page${!sidebarOpen ? " ih-aside-collapsed" : ""}`}>
    <header className={`ih-discussion-header ${headerStyles.header}`} inert={mobile && sidebarOpen}><div className="ih-discussion-heading"><Link className="ih-thread-back" href="/" scroll={false} aria-label="Quay lại bảng ý tưởng"><ChevronLeft size={16} aria-hidden="true"/></Link><h1 id="discussion-title">Thảo luận <span className="ih-comment-count">{visible?mergeComments(visible,outbox.items).length:(idea.data?.commentCount??0)+outbox.items.length}</span></h1></div><div className={`ih-discussion-actions ${headerStyles.actions}`}><NotificationBell/><HighlightPen active={highlights.active} disabled={!highlights.canEdit} onClick={highlights.toggle}/>{user&&<button ref={searchButton} className="ih-about-toggle" aria-label="Tìm trong phòng" aria-expanded={searchOpen&&sidebarOpen} onClick={()=>{if(searchOpen&&sidebarOpen){setSearchOpen(false);if(mobile)setSidebarOpen(false);return;}window.dispatchEvent(new CustomEvent("ideahub:surface-open",{detail:"room-search"}));setSearchOpen(true);setSidebarOpen(true);}}><Search size={17}/></button>}<div className={`ih-discussion-sort ${headerStyles.sort}`}><ArrowDownUp className="ih-sort-compact-icon" size={16} aria-hidden="true"/><span className="ih-sort-caption">Sắp xếp</span><Select label="Sắp xếp bình luận" value={sort} onChange={setSort} disabled={!idea.data} options={[{ value: "old", label: "Cũ nhất" }, { value: "new", label: "Mới nhất" }, { value: "discussed", label: "Bàn luận nhiều nhất" }]}/></div>{!sidebarOpen && <button ref={reveal} className="ih-about-toggle" aria-label="Mở thanh thông tin ý tưởng" aria-controls="idea-panel" aria-expanded={false} onClick={() => toggleSidebar(true)}><PanelRightOpen size={17} aria-hidden="true"/></button>}</div></header>
    <button type="button" className="ih-aside-scrim" hidden={!sidebarOpen} aria-label="Đóng thanh thông tin ý tưởng" onClick={() => toggleSidebar(false)}/>
    <div className="ih-thread-layout"><div className="ih-thread-main" inert={mobile && sidebarOpen}>{navigationLoading&&<p className="ih-message-navigation-status" role="status">Đang mở tin nhắn…</p>}<section ref={scrollBox} className="ih-thread-comments" data-sort={sort} tabIndex={-1} data-idea-id={id} data-user-id={user?.id} aria-label="Nội dung thảo luận" aria-busy={navigationLoading} onPointerDown={cancelNavigation} onWheel={cancelNavigation} onKeyDown={event=>{if(["ArrowUp","ArrowDown","PageUp","PageDown","Home","End"].includes(event.key))cancelNavigation();}} onScroll={recordScroll}>
      <div className="ih-thread-content">
      {highlights.error && <p className="ih-inline-error" role="alert">{highlights.error}</p>}
      {error ? <ErrorState error={error} retry={() => { session.refetch(); idea.refetch(); }}/> : !idea.data ? <LoadingState label="Đang mở thảo luận..."/> : <>
        {navigationError&&<p className="ih-inline-error" role="alert">{navigationError}<button className="ih-reply-button" onClick={()=>void revealComment(failedTarget.current)}>Thử lại</button></p>}{mute.error&&<p className="ih-inline-error" role="alert">{mute.error.message}</p>}{pin.error&&<p className="ih-inline-error" role="alert">{pin.error.message}</p>}
        {join.error && <div className="ih-inline-error" role="alert">{join.error.message}<button className="ih-reply-button" onClick={() => join.mutate()} disabled={join.isPending}>Thử tham gia lại</button></div>}
        {!user ? <div className="ih-thread-login"><h2>Cùng góp một góc nhìn</h2><p>Đăng nhập để tham gia cuộc thảo luận này</p><button className="ih-primary" type="button" onClick={() => requestLogin(undefined,window.location.pathname+window.location.search)}>Đăng nhập để tham gia</button></div> : comments.error && !thread.length ? <ErrorState error={comments.error} retry={() => { comments.refetch(); }}/> : comments.isPending && !thread.length ? <LoadingState label="Đang tải bình luận..."/> : !thread.length ? <p className="ih-thread-empty">Cuộc thảo luận đang chờ góc nhìn đầu tiên của bạn</p> : <CommentTree allChildren={allTree} members={members.data??[]} onEdit={editComment} onDelete={deleteComment} revise={outbox.revise} unread={unreadComments} ideaId={id} creatorId={idea.data.creator.id} userId={user.id} children={tree} expanded={expanded} toggle={toggleReplies} target={target} setTarget={setTarget} retry={outbox.retry} dismiss={outbox.dismiss} submit={submit} canPin={!!idea.data.joined} pinPending={pin.isPending?pin.variables?.commentId:undefined} onPin={(commentId,pinned)=>pin.mutate({commentId,pinned})} onImage={setSelectedImage}/>}
      </>}
      </div>
      <p className="ih-sr" role="status" aria-live="polite">{status}</p>
    </section>
    {feed.queued.length > 0 ? <button type="button" className="ih-new-messages" onClick={showNewMessages}>
      {sort === "old" && <ArrowDown size={14} aria-hidden="true"/>}<span>{feed.queued.length} tin mới</span>
    </button> : awayFromLatest && hasMessages && <button type="button" className="ih-new-messages" onClick={() => jumpToLatest(true)}>
      <ArrowDown size={14} aria-hidden="true"/>Về tin mới nhất
    </button>}{idea.data && user && <CommentEditor draftKey={`comment:${id}`} label="Thêm góc nhìn của bạn" members={members.data??[]} pending={false} onSubmit={(text,files,mentions)=>submit(text,null,files,mentions)}/>}</div>
    <aside ref={panel} hidden={!sidebarOpen} className="ih-thread-aside" id="idea-panel" role={mobile && sidebarOpen ? "dialog" : undefined} aria-modal={mobile && sidebarOpen ? true : undefined} aria-label={searchOpen?"Tìm trong phòng":"Thông tin ý tưởng"}>{searchOpen?<RoomSearch ideaId={id} members={members.data??[]} onReveal={revealComment} onClose={()=>{setSearchOpen(false);if(mobile)setSidebarOpen(false);searchButton.current?.focus();}}/>:<><div className="ih-about-top"><span className="ih-about-label">VỀ Ý TƯỞNG NÀY</span><div className="ih-about-actions"><HighlightPen className="ih-aside-highlight-pen" active={highlights.active} disabled={!highlights.canEdit} onClick={highlights.toggle}/><button ref={close} className="ih-about-close" aria-label="Thu gọn thông tin ý tưởng" aria-controls="idea-panel" aria-expanded={true} onClick={() => toggleSidebar(false)}><X size={15} aria-hidden="true"/></button></div></div>{idea.data ? <><HighlightableText as="h2" id="idea-title" source="title" text={idea.data.title}/><HighlightableText className="ih-thread-description" source="description" text={idea.data.description}/><IdeaStatusControl idea={idea.data}/>{user&&idea.data.joined&&<button className="ih-room-mute" disabled={mute.isPending||!settings.data} onClick={()=>mute.mutate(!settings.data?.muted)}>{settings.data?.muted?<BellOff size={14}/>:<Bell size={14}/>}<span>{settings.data?.muted?"Bật thông báo phòng":"Tắt popup và push của phòng"}</span></button>}<div className="ih-about-divider"/><div className="ih-about-label">NGƯỜI KHỞI XƯỚNG</div><div className="ih-post-byline"><Avatar person={idea.data.creator}/><div><span className="ih-thread-owner">{idea.data.creator.name}</span><time dateTime={idea.data.createdAt}>Tạo {relativeTime(idea.data.createdAt)}</time></div></div><div className="ih-about-divider"/><div className="ih-about-members"><strong>{idea.data.memberCount}</strong><span>người tham gia</span></div><div className="ih-about-divider"/><div className="ih-about-label">TAGS</div><div className="ih-about-tags">{idea.data.tags.map(tag => <span key={tag} className="ih-tag">{tag}</span>)}</div><div className="ih-about-divider"/><SharedFiles comments={comments.data??[]} onReveal={revealComment} onImage={setSelectedImage}/><div className="ih-about-divider"/><RecapFiles key={`${id}:${user?.id ?? "guest"}`} ideaId={id} onReveal={revealComment}/>{user?.id===idea.data.creator.id&&<DeleteIdea idea={idea.data}/>}<span className="ih-thread-side-brand">ideahub.</span></>: <p className="ih-thread-empty">{error ? "Thông tin chưa có sẵn" : "Đang tải thông tin..."}</p>}</>}</aside>
    </div>
  </section>{selectedImage&&<AttachmentViewer attachment={selectedImage} onClose={()=>setSelectedImage(null)}/>}
  <p className="ih-sr" role="status">{highlights.notice}</p>{highlights.menu}
  </main></HighlightRanges.Provider>;
}

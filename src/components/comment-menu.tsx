"use client";
import {createPortal} from "react-dom";
import {useFloatingPanel} from "./use-floating-panel";
import { useEffect, useRef, useState } from "react";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useSurface } from "./use-surface";
export function CommentMenu({onEdit,onDelete}:{onEdit:()=>void;onDelete?:()=>void}) {
  const [open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),item=useRef<HTMLButtonElement>(null);
  const menu=useRef<HTMLDivElement>(null),position=useFloatingPanel(open,trigger,menu,{width:180,maxHeight:120});
  const visible = open && position.visibility === "visible";
  useSurface(open,()=>setOpen(false));
  useEffect(() => {
    if (visible) item.current?.focus({ preventScroll: true });
  }, [visible]);
  useEffect(()=>{
    if(!open)return;
    const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node)&&!menu.current?.contains(event.target as Node))setOpen(false);};
    document.addEventListener("pointerdown",outside);return()=>document.removeEventListener("pointerdown",outside);
  },[open]);
  return <div className="ih-comment-menu" ref={root} onBlur={e=>{if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget as Node)&&!menu.current?.contains(e.relatedTarget as Node))setOpen(false);}} onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();setOpen(false);trigger.current?.focus();}}}>
    <button type="button" ref={trigger} aria-label="Tùy chọn bình luận" aria-haspopup="menu" aria-expanded={open} onClick={()=>setOpen(!open)}><MoreHorizontal size={16}/></button>
    {open && createPortal(<div ref={menu} className="ih-comment-popover" style={position} role="menu" aria-label="Thao tác bình luận"
      onKeyDown={event => {
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const index = items.indexOf(event.target as HTMLButtonElement);
          items[(index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
        }
      }}>
      <button type="button" role="menuitem" ref={item} onClick={()=>{setOpen(false);onEdit();}}><Pencil size={14} aria-hidden="true"/>Chỉnh sửa</button>
      {onDelete && <button type="button" role="menuitem" className="ih-comment-delete-action" onClick={()=>{setOpen(false);onDelete();}}><Trash2 size={14} aria-hidden="true"/>Xóa tin nhắn</button>}
    </div>, trigger.current?.closest("dialog") ?? document.body)}
  </div>;
}

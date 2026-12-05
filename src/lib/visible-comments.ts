/** A removed ancestor is kept in storage so existing replies retain their lineage. */
export function visibleComments<T extends { id: string; parentId: string | null; deletedAt?: string }>(comments: T[]): T[] {
  const deleted = new Map(comments.filter(comment => comment.deletedAt).map(comment => [comment.id, comment.parentId]));
  if (!deleted.size) return comments;
  return comments.flatMap(comment => {
    if (comment.deletedAt) return [];
    let parentId = comment.parentId;
    const visited = new Set([comment.id]);
    while (parentId && deleted.has(parentId)) {
      if (visited.has(parentId)) { parentId = null; break; }
      visited.add(parentId);
      parentId = deleted.get(parentId) ?? null;
    }
    if (parentId === comment.id && parentId !== comment.parentId) parentId = null;
    return [parentId === comment.parentId ? comment : { ...comment, parentId }];
  });
}

import type { Author, Category, Comment, IdeaStatus } from "@/lib/domain";
import type { IdeaHighlights } from "@/lib/idea-highlights";
import type { StoredAttachment } from "./attachment-record";
export interface IdeaRecord {
  id: string; title: string; description: string; category: Category; tags: string[];
  creator: Author; createdAt: string; members: string[];
  memberJoinedAt?: Record<string, string>;
  memberReadCursor?: Record<string, string>; // Historical baseline; never advance when opening a branch.
  memberReadComments?: Record<string, string[]>;
  discussionVersion?:number;
  highlights?: IdeaHighlights;
  importedHighlightDigests?: string[];
  status?: IdeaStatus; // Shared classification; legacy new maps to potential.
  statusUpdatedBy?: string;
  statusUpdatedAt?: string;
  memberArchived?: Record<string, boolean>;
}
export interface DataState { users?:Author[];notifications?:import("./collaboration").StoredNotification[];mutedRooms?:Record<string,string[]>;pushKeys?:{publicKey:string;privateKey:string};pushSubscriptions?:(import("@/lib/domain").PushRegistration & {userId:string})[]; version: 1; ideas: IdeaRecord[]; comments: Comment[]; attachments?:StoredAttachment[] }
/** Operations must complete synchronously inside the transaction; no side effects or network I/O. */
export interface StateStore {
  read<T>(reader: (state: DataState) => T): Promise<T>;
  transact<T>(operation: (state: DataState) => T): Promise<T>;
}

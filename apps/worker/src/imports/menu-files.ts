import { type StoredFileRow } from '@radd/db';
import { menuPageKey, uploadKey } from '@radd/shared';
import { type ObjectStorage } from '@radd/storage';

/**
 * Deletes everything storage may hold of a menu file, except the keys in `keep`: the object its row
 * names, the original upload and the clean copy. All of them every time, because a crash can leave
 * either one behind, and an upload link still works for some minutes after it was used. Deleting
 * what is not there succeeds.
 */
export async function deleteMenuFile(
  storage: ObjectStorage,
  file: StoredFileRow,
  keep: readonly string[] = [],
): Promise<void> {
  const keys = new Set([
    file.storageKey,
    uploadKey(file.organizationId, file.id),
    menuPageKey(file.organizationId, file.id),
  ]);
  for (const key of keys) {
    if (!keep.includes(key)) await storage.delete(file.bucket, key);
  }
}

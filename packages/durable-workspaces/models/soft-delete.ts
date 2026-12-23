// Deletes are soft: the row keeps `deleted_at` (and who deleted it in `deleted_by`) and every read leaves it
// out. The operations hand rows out without these columns, so API responses keep their shape.
export type SoftDeleteColumns = "deletedAt" | "deletedBy";

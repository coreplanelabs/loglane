import { customType } from "drizzle-orm/sqlite-core";

// A JSON text column that reads a value it cannot parse as null instead of throwing, so one bad row
// cannot fail a whole list. The operations check what they read and skip or repair what is unusable.
export const lenientJson = customType<{ data: unknown; driverData: string }>({
  dataType: () => "text",
  toDriver: (value) => JSON.stringify(value),
  fromDriver: (value) => {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  },
});

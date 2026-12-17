import postgres from "postgres";
import { config } from "./config.ts";

// prepare:false is required behind Supabase's transaction pooler.
export const sql = postgres(config.databaseUrl, { prepare: false, max: 3 });

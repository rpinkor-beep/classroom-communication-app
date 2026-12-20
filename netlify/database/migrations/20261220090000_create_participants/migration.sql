CREATE TABLE IF NOT EXISTS "looper_participants" (
	"id" uuid PRIMARY KEY,
	"name" text NOT NULL,
	"school" text NOT NULL,
	"stage" integer NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

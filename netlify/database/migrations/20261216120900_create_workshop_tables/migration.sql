CREATE TABLE "facilitator_sessions" (
	"digest" text PRIMARY KEY,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "facilitator_login_limits" (
	"bucket" text PRIMARY KEY,
	"attempts" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stage_one_submissions" (
	"id" uuid PRIMARY KEY,
	"levels" jsonb NOT NULL,
	"custom_levels" jsonb NOT NULL
);

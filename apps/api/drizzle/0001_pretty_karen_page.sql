CREATE TYPE "public"."rule_fail_action" AS ENUM('reject', 'review');--> statement-breakpoint
CREATE TYPE "public"."rule_not_found_action" AS ENUM('review', 'ignore');--> statement-breakpoint
CREATE TYPE "public"."rule_severity" AS ENUM('critical', 'major', 'minor');--> statement-breakpoint
CREATE TABLE "rules" (
	"number" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "rules_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title" text NOT NULL,
	"question" text NOT NULL,
	"requirement" text NOT NULL,
	"severity" "rule_severity" NOT NULL,
	"fail_action" "rule_fail_action",
	"not_found_action" "rule_not_found_action",
	"active" boolean DEFAULT true NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rules" ADD CONSTRAINT "rules_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
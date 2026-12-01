CREATE TYPE "public"."check_decision" AS ENUM('approved', 'human_review', 'rejected');--> statement-breakpoint
CREATE TABLE "compliance_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"decision" "check_decision" NOT NULL,
	"score" integer NOT NULL,
	"report" jsonb NOT NULL,
	"duration_ms" integer NOT NULL,
	"agent_run_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lease_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"filename" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"content_hash" text NOT NULL,
	"s3_key" text NOT NULL,
	"agent_document_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "compliance_checks" ADD CONSTRAINT "compliance_checks_document_id_lease_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."lease_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lease_documents" ADD CONSTRAINT "lease_documents_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "compliance_checks_doc_created" ON "compliance_checks" USING btree ("document_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "lease_documents_owner_hash" ON "lease_documents" USING btree ("owner_id","content_hash");--> statement-breakpoint
CREATE INDEX "lease_documents_created_at" ON "lease_documents" USING btree ("created_at");
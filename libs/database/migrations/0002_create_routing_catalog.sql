CREATE TABLE "alias_targets" (
	"alias_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"provider_id" uuid NOT NULL,
	"model" text NOT NULL,
	CONSTRAINT "alias_targets_pk" PRIMARY KEY("alias_id","position"),
	CONSTRAINT "alias_targets_position_non_negative" CHECK ("alias_targets"."position" >= 0),
	CONSTRAINT "alias_targets_model_not_empty" CHECK (char_length("alias_targets"."model") > 0)
);
--> statement-breakpoint
CREATE TABLE "model_aliases" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_aliases_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "providers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"slug" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "providers_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "alias_targets" ADD CONSTRAINT "alias_targets_alias_id_fk" FOREIGN KEY ("alias_id") REFERENCES "public"."model_aliases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alias_targets" ADD CONSTRAINT "alias_targets_provider_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE restrict ON UPDATE no action;
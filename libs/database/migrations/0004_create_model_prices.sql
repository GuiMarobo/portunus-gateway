CREATE TABLE "model_prices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"provider_id" uuid NOT NULL,
	"model" text NOT NULL,
	"input_micro_usd_per_1m" bigint NOT NULL,
	"output_micro_usd_per_1m" bigint NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_prices_input_non_negative" CHECK ("model_prices"."input_micro_usd_per_1m" >= 0),
	CONSTRAINT "model_prices_output_non_negative" CHECK ("model_prices"."output_micro_usd_per_1m" >= 0),
	CONSTRAINT "model_prices_model_not_empty" CHECK (char_length("model_prices"."model") > 0)
);
--> statement-breakpoint
ALTER TABLE "model_prices" ADD CONSTRAINT "model_prices_provider_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "model_prices_provider_model_valid_from_unique" ON "model_prices" USING btree ("provider_id","model","valid_from");
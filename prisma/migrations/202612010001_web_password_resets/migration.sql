CREATE TABLE "web_password_resets" (
    "account_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "otp_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "resend_available_at" TIMESTAMPTZ(6) NOT NULL,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMPTZ(6),
    CONSTRAINT "web_password_resets_pkey" PRIMARY KEY ("account_id"),
    CONSTRAINT "web_password_resets_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "web_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "web_password_resets_attempt_count_check" CHECK ("attempt_count" >= 0)
);

CREATE UNIQUE INDEX "web_password_resets_id_key" ON "web_password_resets"("id");
CREATE INDEX "web_password_resets_expires_at_idx" ON "web_password_resets"("expires_at");

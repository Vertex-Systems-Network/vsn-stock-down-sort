-- Optional merchant-provided SMTP transport for low-stock alert email
ALTER TABLE "AlertSetting" ADD COLUMN "smtpHost" TEXT;
ALTER TABLE "AlertSetting" ADD COLUMN "smtpPort" INTEGER;
ALTER TABLE "AlertSetting" ADD COLUMN "smtpUser" TEXT;
ALTER TABLE "AlertSetting" ADD COLUMN "smtpPasswordCiphertext" TEXT;
ALTER TABLE "AlertSetting" ADD COLUMN "smtpFromEmail" TEXT;

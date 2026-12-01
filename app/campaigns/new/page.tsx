import { connection } from "next/server";
import { PageHeader } from "@/components/ui";
import { UploadForm } from "@/components/upload-form";
import { config, resendConfigured } from "@/lib/config";

export const metadata = { title: "New campaign · Glowleaf" };

export default async function NewCampaign() {
  await connection();
  return (
    <div className="space-y-6">
      <PageHeader index="02 · New campaign" title="New campaign" subtitle="Upload the creator roster. The whole workbook is validated before anything is sent." />
      <UploadForm
        resendConfigured={resendConfigured()}
        demoEnabled={config.demoMode()}
        defaults={{ reminder: config.reminderDelayMinutes(), final: config.finalResponseWindowMinutes() }}
      />
    </div>
  );
}

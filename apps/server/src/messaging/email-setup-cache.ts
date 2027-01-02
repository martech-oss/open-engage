import { createDatabase } from "@openengage/database/client";
import {
  EmailTrackingEventRepository,
  MessagingDeliveryPreparationRepository,
} from "@openengage/database/messaging";

import { PermanentChannelError } from "../channels";
import type { RuntimeEnv } from "../env";
import { EmailTemplateServiceError, resolveEmailRenderOptions } from "./email-template-service";

/**
 * Reads what every recipient of one automation email shares: the template,
 * the workspace's variables and brand, and its tracking settings. Keep one per
 * queue batch and no longer, so that an edit applies from the next batch. Consent
 * and suppression are per recipient and never belong here.
 */
export class EmailSetupCache {
  private readonly setups = new Map<string, ReturnType<EmailSetupCache["load"]>>();

  public constructor(private readonly env: Pick<RuntimeEnv, "DB" | "APP_URL">) {}

  public get(workspaceId: string, templateId: string): ReturnType<EmailSetupCache["load"]> {
    const key = `${workspaceId}:${templateId}`;
    const cached = this.setups.get(key);
    if (cached) return cached;
    const setup = this.load(workspaceId, templateId);
    this.setups.set(key, setup);
    // A failed read must not fail the messages that come after it.
    setup.catch(() => this.setups.delete(key));
    return setup;
  }

  private async load(workspaceId: string, templateId: string) {
    const database = createDatabase(this.env.DB);
    const preparation = new MessagingDeliveryPreparationRepository(database);
    const [template, message, workspace, tracking] = await Promise.all([
      preparation.findSendableTemplate(workspaceId, templateId),
      preparation.readMessageVariables(workspaceId),
      preparation.readWorkspaceTemplateContext(workspaceId),
      new EmailTrackingEventRepository(database).readSettings(workspaceId),
    ]);
    if (!template) throw new PermanentChannelError("Email template is missing");
    try {
      const renderOptions = await resolveEmailRenderOptions(
        database,
        workspaceId,
        this.env.APP_URL,
        template.content,
        false,
      );
      return { template, message, workspace, tracking, renderOptions };
    } catch (error) {
      if (error instanceof EmailTemplateServiceError) {
        throw new PermanentChannelError("Email template references an unavailable image");
      }
      throw error;
    }
  }
}

import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import {
  acquisitionReportSchema,
  automationsReportSchema,
  campaignsReportSchema,
  campaignReportQuerySchema,
  lifecycleReportQuerySchema,
  lifecycleReportSchema,
  contactsReportSchema,
  dealsReportSchema,
  emailsReportSchema,
  reportDateRangeSchema,
  reportQuerySchema,
  reportsOverviewSchema,
  siteReportSchema,
} from "@openengage/core/reports";

import { authedErrors } from "../shared/errors";

/** Reports are analyst-and-above; the range is validated by the shared schema. */
const analystErrors = authedErrors;

const rangeInput = reportDateRangeSchema;

export const reportsContract = {
  acquisition: oc
    .meta(openapi({ method: "GET", path: "/reports/acquisition" }))
    .errors(analystErrors)
    .input(reportQuerySchema)
    .output(acquisitionReportSchema),
  overview: oc
    .meta(openapi({ method: "GET", path: "/reports/overview" }))
    .errors(analystErrors)
    .input(reportQuerySchema)
    .output(reportsOverviewSchema),
  contacts: oc
    .meta(openapi({ method: "GET", path: "/reports/contacts" }))
    .errors(analystErrors)
    .input(rangeInput)
    .output(contactsReportSchema),
  automations: oc
    .meta(openapi({ method: "GET", path: "/reports/automations" }))
    .errors(analystErrors)
    .input(rangeInput)
    .output(automationsReportSchema),
  emails: oc
    .meta(openapi({ method: "GET", path: "/reports/emails" }))
    .errors(analystErrors)
    .input(rangeInput)
    .output(emailsReportSchema),
  deals: oc
    .meta(openapi({ method: "GET", path: "/reports/deals" }))
    .errors(analystErrors)
    .input(reportQuerySchema)
    .output(dealsReportSchema),
  site: oc
    .meta(openapi({ method: "GET", path: "/reports/site" }))
    .errors(analystErrors)
    .input(rangeInput)
    .output(siteReportSchema),
  lifecycle: oc
    .meta(openapi({ method: "GET", path: "/reports/lifecycle" }))
    .errors(analystErrors)
    .input(lifecycleReportQuerySchema)
    .output(lifecycleReportSchema),
  campaigns: oc
    .meta(openapi({ method: "GET", path: "/reports/campaigns" }))
    .errors(analystErrors)
    .input(campaignReportQuerySchema)
    .output(campaignsReportSchema),
};

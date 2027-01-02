import { Upload } from "lucide-react";
import type { ReactNode } from "react";

import { PageLayout } from "@/components/app-ui";
import { Button } from "@/components/ui/button";
import { useWorkspaceFormatters } from "@/lib/workspace-time";
import type { WorkspaceCapabilities } from "@openengage/core/workspaces";

import type { AssetSearch, AssetSummary } from "../asset-api";
import { AssetActions } from "./actions";
import { createAssetColumns } from "./columns";
import { useAssetsPageController } from "./controller";
import { AssetDialogs } from "./dialogs";
import { AssetsToolbar } from "./toolbar";
import { AssetCollectionView } from "./view";

export function AssetsPage({
  initialSearch,
  capabilities,
}: {
  initialSearch: AssetSearch;
  capabilities: WorkspaceCapabilities;
}): ReactNode {
  const { formatDateTime } = useWorkspaceFormatters();
  const controller = useAssetsPageController(initialSearch, capabilities);
  const renderActions = (asset: AssetSummary): ReactNode => (
    <AssetActions
      asset={asset}
      canWrite={controller.canWrite}
      canDelete={controller.canDelete}
      handlers={controller.actionHandlers}
    />
  );
  const columns = createAssetColumns(renderActions, formatDateTime);
  return (
    <PageLayout
      title="アセット"
      action={
        controller.canWrite ? (
          <Button onClick={() => controller.setUploadOpen(true)}>
            <Upload data-icon="inline-start" />
            アップロード
          </Button>
        ) : undefined
      }
    >
      <AssetsToolbar
        search={initialSearch}
        queryText={controller.queryText}
        onQueryTextChange={controller.setQueryText}
        onSearchChange={controller.setSearch}
      />
      <AssetCollectionView
        view={initialSearch.view}
        items={controller.items}
        total={controller.total}
        loading={controller.loading}
        stale={controller.stale}
        pagination={controller.pagination}
        columns={columns}
        renderActions={renderActions}
      />
      <AssetDialogs
        canWrite={controller.canWrite}
        uploadOpen={controller.uploadOpen}
        onUploadOpenChange={controller.setUploadOpen}
        onUploaded={controller.finishUpload}
        editing={controller.editing}
        onEditingChange={controller.setEditing}
        onSaveEdit={controller.saveEdit}
        replacing={controller.replacing}
        onReplacingChange={controller.setReplacing}
        onReplaced={controller.finishReplacement}
      />
    </PageLayout>
  );
}

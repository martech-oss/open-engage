export const workspaceErrors = {
  UNAUTHORIZED: {
    message: "ログインが必要です",
  },
  INVALID_API_KEY: {
    message: "APIキーが無効です",
  },
  WORKSPACE_REQUIRED: {
    message: "利用可能なワークスペースがありません",
  },
  ORIGIN_MISMATCH: {
    message: "許可されていないOriginです",
  },
} as const;

export const forbiddenError = {
  FORBIDDEN: { message: "この操作を行う権限がありません" },
} as const;

export const authedErrors = { ...workspaceErrors, ...forbiddenError } as const;

export const sessionErrors = {
  UNAUTHORIZED: workspaceErrors.UNAUTHORIZED,
  ORIGIN_MISMATCH: workspaceErrors.ORIGIN_MISMATCH,
} as const;

export const contactNotFoundError = {
  CONTACT_NOT_FOUND: { message: "連絡先が見つかりません" },
} as const;

/** AI generation failures. `failedMessage` names what the model could not produce. */
export function aiGenerationErrors(failedMessage: string) {
  return {
    AI_GENERATION_FAILED: { message: failedMessage },
    AI_GENERATION_UNAVAILABLE: { message: "AI生成を現在利用できません" },
    AI_GENERATION_TIMEOUT: { message: "AI生成がタイムアウトしました" },
  } as const;
}

export const briefContextErrors = {
  BRIEF_NOT_FOUND: { message: "施策ブリーフが見つかりません" },
  BRIEF_NOT_APPROVED: { message: "承認済みの施策ブリーフが必要です" },
  BRIEF_REVISION_CONFLICT: { message: "施策ブリーフのrevisionが一致しません" },
} as const;

export const projectBriefNotFoundError = {
  PROJECT_BRIEF_NOT_FOUND: { message: "施策ブリーフが見つかりません" },
} as const;

export const projectBriefStateErrors = {
  INVALID_BRIEF_STATE: { message: "現在の状態ではこの操作を実行できません" },
  BRIEF_WRITE_CONFLICT: {
    message: "施策ブリーフが更新されています。最新の内容を再読み込みしてください",
  },
} as const;

export const projectBriefMemberError = {
  INVALID_BRIEF_MEMBER: { message: "担当者または承認者が無効です" },
} as const;

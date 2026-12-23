// Single source of truth for everything that crosses the wire between fardeskd and its clients.
// JSON Schema files in schema/ and the golden fixtures in schema/fixtures/ are generated from here.
// The schemas live in one file per subject (version, states, machine, session, activity, folders, requests, telemetry,
// hub, errors, stream, auth); this file re-exports them all, so every importer keeps this one path.
import { z } from "zod";
import { machineNameRequestSchema } from "./machineName.js";
import { labelPaletteSchema, labelWriterSchema, sessionLabelSchema } from "./label.js";
import { actionResultSchema, imageResultSchema, messageResultSchema, nameResultSchema, okResultSchema } from "./results.js";

import { notificationTypeSchema } from "./notificationType.js";
import { pushModeSchema, pushRelayRequestSchema } from "./pushRelay.js";

import { machineHealthSchema, updateStatusSchema } from "./machineStatus.js";
import {
  ghosttyAutomationSchema, permissionDecisionSchema, permissionModeSchema, permissionStateSchema, planChoiceSchema,
  replyModeSchema, sessionStatusSchema, waitingReasonSchema,
} from "./states.js";
import { machineSchema } from "./machine.js";
import { sessionSummarySchema } from "./session.js";
import {
  activityDetailSchema, activityPageSchema, activitySchema, detailLineSchema, detailSectionSchema, questionPartSchema,
  toolActivitySchema,
} from "./activity.js";
import { folderSearchSchema, recentFoldersSchema } from "./folders.js";
import { telemetryBatchSchema, telemetryListSchema, telemetryReportSchema, telemetryResultSchema } from "./telemetry.js";
import {
  answerRequestSchema, attachmentResultSchema, chatRequestSchema, closedTargetSchema, coordinatorRequestSchema,
  coordinatorMemorySchema, coordinatorStateSchema, deviceRequestSchema, dialogAnswerRequestSchema, ghosttyProbeResultSchema, hiddenSessionListSchema,
  hiddenSessionSchema, killRequestSchema, killResultSchema, labelRequestSchema, messageRequestSchema, muteRequestSchema,
  newSessionRequestSchema, notificationPauseRequestSchema, notificationStateSchema, permissionRequestSchema,
  setModelRequestSchema,
} from "./requests.js";
import {
  hubMachineSchema, hubReasonSchema, hubStateSchema, standInKeysSchema, machineUpdateResultSchema, updateAllMachineSchema, updateAllResultSchema,
} from "./hub.js";
import { hubMessageListSchema, hubMessageOutcomeSchema } from "./hubMessages.js";
import { errorCodeSchema, errorResponseSchema } from "./errors.js";
import { streamEventSchema } from "./stream.js";
import {
  authDeviceListSchema, authDeviceSchema, loginResultSchema, logoutRequestSchema, pairCodeResultSchema, pairRequestSchema,
  pairingPayloadSchema, peerSchema, revokeRequestSchema, revokeResultSchema,
} from "./auth.js";
import { screenDialogAnswerRequestSchema, screenDialogResultSchema } from "./screenDialog.js";
import { dismissAttentionRequestSchema } from "./attention.js";

export { machineHealthSchema, tailscaleStateSchema, updateStateSchema, updateStatusSchema } from "./machineStatus.js";
export { notificationTypeSchema } from "./notificationType.js";
export { pushModeSchema, pushRelayRequestSchema } from "./pushRelay.js";
export { actionResultSchema, imageResultSchema, messageResultSchema, nameResultSchema, okResultSchema } from "./results.js";
export { IMAGE_HASH_PATTERN, labelColorSchema, labelPaletteSchema, labelSourceSchema, labelWriterSchema, sessionLabelSchema } from "./label.js";

export { attentionIdSchema, dismissAttentionRequestSchema } from "./attention.js";
export type { DismissAttentionRequest } from "./attention.js";
export { CONTRACT_VERSION } from "./version.js";
export {
  apnsEnvironmentSchema, dialogStateSchema, ghosttyAutomationSchema, machineOsSchema, permissionDecisionSchema,
  permissionModeSchema, permissionStateSchema, planChoiceSchema, questionStateSchema, replyModeSchema, sessionStatusSchema,
  toolStatusSchema, waitingReasonSchema,
} from "./states.js";
export * from "./machine.js";
export * from "./session.js";
export * from "./activity.js";
export * from "./folders.js";
export * from "./requests.js";
export * from "./telemetry.js";
export * from "./hub.js";
export * from "./hubMessages.js";
export * from "./errors.js";
export * from "./stream.js";
export * from "./auth.js";
export * from "./screenDialog.js";

export const contractSchemas = {
  Machine: machineSchema,
  SessionSummary: sessionSummarySchema,
  Activity: activitySchema,
  ActivityPage: activityPageSchema,
  ActivityDetail: activityDetailSchema,
  RecentFolders: recentFoldersSchema,
  FolderSearch: folderSearchSchema,
  CoordinatorState: coordinatorStateSchema,
  CoordinatorMemory: coordinatorMemorySchema,
  MessageRequest: messageRequestSchema,
  KillRequest: killRequestSchema,
  GhosttyProbeResult: ghosttyProbeResultSchema,
  KillResult: killResultSchema,
  AttachmentResult: attachmentResultSchema,
  TelemetryReport: telemetryReportSchema,
  TelemetryBatch: telemetryBatchSchema,
  TelemetryResult: telemetryResultSchema,
  TelemetryList: telemetryListSchema,
  PermissionRequest: permissionRequestSchema,
  MachineHealth: machineHealthSchema,
  AnswerRequest: answerRequestSchema,
  ChatRequest: chatRequestSchema, DialogAnswerRequest: dialogAnswerRequestSchema, SetModelRequest: setModelRequestSchema,
  ScreenDialogResult: screenDialogResultSchema, ScreenDialogAnswerRequest: screenDialogAnswerRequestSchema,
  MuteRequest: muteRequestSchema,
  DismissAttentionRequest: dismissAttentionRequestSchema,
  LabelRequest: labelRequestSchema,
  MachineNameRequest: machineNameRequestSchema,
  LabelPalette: labelPaletteSchema,
  NewSessionRequest: newSessionRequestSchema,
  CoordinatorRequest: coordinatorRequestSchema,
  DeviceRequest: deviceRequestSchema,
  PushRelayRequest: pushRelayRequestSchema,
  ActionResult: actionResultSchema,
  NotificationPauseRequest: notificationPauseRequestSchema,
  NotificationState: notificationStateSchema,
  HiddenSessionList: hiddenSessionListSchema,
  HubMachine: hubMachineSchema,
  HubState: hubStateSchema,
  StandInKeys: standInKeysSchema,
  MachineUpdateResult: machineUpdateResultSchema,
  UpdateAllResult: updateAllResultSchema,
  HubMessageList: hubMessageListSchema,
  OkResult: okResultSchema,
  ImageResult: imageResultSchema,
  NameResult: nameResultSchema,
  MessageResult: messageResultSchema,
  ErrorResponse: errorResponseSchema,
  StreamEvent: streamEventSchema,
  PairingPayload: pairingPayloadSchema,
  PairRequest: pairRequestSchema,
  PairCodeResult: pairCodeResultSchema,
  LoginResult: loginResultSchema,
  LogoutRequest: logoutRequestSchema,
  AuthDeviceList: authDeviceListSchema,
  RevokeRequest: revokeRequestSchema,
  RevokeResult: revokeResultSchema,
} as const;

export type ContractName = keyof typeof contractSchemas;
export type SessionStatus = z.infer<typeof sessionStatusSchema>;
export type WaitingReason = z.infer<typeof waitingReasonSchema>;
export type { Agent, AgentInfo } from "./agent.js";
export type ReplyMode = z.infer<typeof replyModeSchema>;
export type PermissionState = z.infer<typeof permissionStateSchema>;
export type PermissionDecision = z.infer<typeof permissionDecisionSchema>;
export type PlanChoice = z.infer<typeof planChoiceSchema>;
export type NotificationType = z.infer<typeof notificationTypeSchema>;
export type SessionLabel = z.infer<typeof sessionLabelSchema>;
export type ImageResult = z.infer<typeof imageResultSchema>;
export type NameResult = z.infer<typeof nameResultSchema>;
export type LabelRequest = z.infer<typeof labelRequestSchema>;
export type MachineNameRequest = z.infer<typeof machineNameRequestSchema>;
export type Machine =z.infer<typeof machineSchema>;
export type QuestionPart = z.infer<typeof questionPartSchema>;
export type LabelWriter = z.infer<typeof labelWriterSchema>;
export type MachineHealth = z.infer<typeof machineHealthSchema>;
export type SessionSummary = z.infer<typeof sessionSummarySchema>;
export type Activity = z.infer<typeof activitySchema>;
export type ToolActivity = z.infer<typeof toolActivitySchema>;
export type ActivityPage = z.infer<typeof activityPageSchema>;
export type ActivityDetail = z.infer<typeof activityDetailSchema>;
export type DetailSection = z.infer<typeof detailSectionSchema>;
export type DetailLine = z.infer<typeof detailLineSchema>;
export type RecentFolders = z.infer<typeof recentFoldersSchema>;
export type FolderSearch = z.infer<typeof folderSearchSchema>;
export type CoordinatorState = z.infer<typeof coordinatorStateSchema>;
export type CoordinatorMemory = z.infer<typeof coordinatorMemorySchema>;
export type NewSessionRequest = z.infer<typeof newSessionRequestSchema>;
export type PermissionMode = z.infer<typeof permissionModeSchema>;
export type HubReason = z.infer<typeof hubReasonSchema>;
export type HubMachine = z.infer<typeof hubMachineSchema>;
export type HubState = z.infer<typeof hubStateSchema>;
export type StandInKeys = z.infer<typeof standInKeysSchema>;
export type HubMessageOutcome = z.infer<typeof hubMessageOutcomeSchema>;
export type HubMessageList = z.infer<typeof hubMessageListSchema>;
export type UpdateStatus = z.infer<typeof updateStatusSchema>;
export type UpdateAllResult = z.infer<typeof updateAllResultSchema>;
export type UpdateAllMachine = z.infer<typeof updateAllMachineSchema>;
export type MachineUpdateResult = z.infer<typeof machineUpdateResultSchema>;
export type CoordinatorRequest = z.infer<typeof coordinatorRequestSchema>;
export type DeviceRequest = z.infer<typeof deviceRequestSchema>;
export type PushRelayRequest = z.infer<typeof pushRelayRequestSchema>;
export type PushMode = z.infer<typeof pushModeSchema>;
export type StreamEvent = z.infer<typeof streamEventSchema>;
export type PairingPayload = z.infer<typeof pairingPayloadSchema>;
export type ErrorCode = z.infer<typeof errorCodeSchema>;
export type PairRequest = z.infer<typeof pairRequestSchema>;
export type PairCodeResult = z.infer<typeof pairCodeResultSchema>;
export type Peer = z.infer<typeof peerSchema>;
export type LoginResult = z.infer<typeof loginResultSchema>;
export type AuthDevice = z.infer<typeof authDeviceSchema>;
export type AuthDeviceList = z.infer<typeof authDeviceListSchema>;
export type RevokeRequest = z.infer<typeof revokeRequestSchema>;
export type ClosedTarget = z.infer<typeof closedTargetSchema>;
export type GhosttyAutomation = z.infer<typeof ghosttyAutomationSchema>;
export type KillRequest = z.infer<typeof killRequestSchema>;
export type AttachmentResult = z.infer<typeof attachmentResultSchema>;
export type TelemetryReport = z.infer<typeof telemetryReportSchema>;
export type NotificationState = z.infer<typeof notificationStateSchema>;
export type HiddenSession = z.infer<typeof hiddenSessionSchema>;

// The enums of the contract: states, reasons, modes and decisions. Re-exported by contract/schema.ts.
import { z } from "zod";

export const sessionStatusSchema = z.enum(["working", "waiting", "idle", "ended"]);
/**
 * What a waiting session needs. "permission" and "question": the daemon holds a request the phone can answer.
 * "terminal": a dialog is open at the computer and the daemon holds no request for it, so only the terminal can answer.
 */
export const waitingReasonSchema = z.enum(["permission", "question", "terminal", "dialog"]);
export const replyModeSchema = z.enum(["composer", "takeover", "resume"]);
export const toolStatusSchema = z.enum(["running", "ok", "error"]);
/** "terminal": the phone was not asked in time and the dialog now waits at the computer (see `typable`). */
export const permissionStateSchema = z.enum(["pending", "allowed", "denied", "expired", "terminal"]);
export const questionStateSchema = z.enum(["pending", "answered", "expired", "terminal"]);
/** A dialog is never handed off to a terminal: it ends answered, or expired when Claude Code withdraws it. */
export const dialogStateSchema = z.enum(["pending", "answered", "expired"]);
/**
 * The decisions only a plan request ("Ready to code?", tool ExitPlanMode) takes, as in Claude Code's terminal prompt.
 * `approve_auto` ("Yes, and use auto mode") only for a plan that waits at the computer whose dialog offers it (feature `plan-at-terminal`).
 */
export const planChoiceSchema = z.enum(["approve_bypass", "approve_manual", "revise", "approve_auto"]);
export const permissionDecisionSchema = z.enum(["allow", "deny", "allow_always", ...planChoiceSchema.options]);
export const machineOsSchema = z.enum(["macos", "linux"]);
/** The Linux distribution, the ID of /etc/os-release ("ubuntu", "arch", "fedora"...; feature "os-distro"). */
export const machineDistroSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,39}$/);
/** Whether the daemon may drive Ghostty through AppleScript (macOS Automation consent): "unknown" until it tried. */
/** "pending" (4.11.3): a call did not answer in time, most likely because the macOS consent dialog waits for Allow. */
export const ghosttyAutomationSchema = z.enum(["ok", "denied", "unknown", "pending"]);
export const apnsEnvironmentSchema = z.enum(["sandbox", "production"]);
/** Claude Code permission modes (Agent SDK `PermissionMode`). Fardesk starts sessions in `bypassPermissions` unless told otherwise. */
export const permissionModeSchema = z.enum(["default", "acceptEdits", "plan", "bypassPermissions", "dontAsk", "auto"]);

export const isoTimestamp = z.iso.datetime();

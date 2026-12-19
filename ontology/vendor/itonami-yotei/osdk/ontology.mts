import { defineCreateObjectAction, defineLink, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

const oneOf = (values: readonly string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((value) => ({
    label: value,
    value: { type: "string" as const, string: value },
  })),
});

export const calendarEvent = defineObject({
  apiName: "CalendarEvent",
  displayName: "Calendar Event",
  pluralDisplayName: "Calendar Events",
  primaryKeyPropertyApiName: "eventId",
  titlePropertyApiName: "title",
  properties: {
    eventId: str(),
    title: str(),
    scheduledAt: ts(),
    durationMinutes: int(),
    status: str(),
    actorKind: str(),
    updatedAt: ts(),
  },
});

export const scheduleProposal = defineObject({
  apiName: "ScheduleProposal",
  displayName: "Schedule Proposal",
  pluralDisplayName: "Schedule Proposals",
  primaryKeyPropertyApiName: "proposalId",
  titlePropertyApiName: "summary",
  properties: {
    proposalId: str(),
    eventId: str(),
    summary: str(),
    proposedAt: ts(),
    decision: str(),
    actorKind: str(),
  },
});

export const reminderRule = defineObject({
  apiName: "ReminderRule",
  displayName: "Reminder Rule",
  pluralDisplayName: "Reminder Rules",
  primaryKeyPropertyApiName: "ruleId",
  titlePropertyApiName: "label",
  properties: {
    ruleId: str(),
    eventId: str(),
    label: str(),
    leadMinutes: int(),
    enabled: bool(),
    actorKind: str(),
  },
});

export const yoteiEventProposals = defineLink({
  apiName: "yotei-event-proposals",
  one: { object: calendarEvent, metadata: { apiName: "proposals" } },
  toMany: { object: scheduleProposal, metadata: { apiName: "event" } },
  manyForeignKeyProperty: "eventId",
});

export const yoteiEventReminders = defineLink({
  apiName: "yotei-event-reminders",
  one: { object: calendarEvent, metadata: { apiName: "reminders" } },
  toMany: { object: reminderRule, metadata: { apiName: "event" } },
  manyForeignKeyProperty: "eventId",
});

export const saveCalendarEvent = defineCreateObjectAction({
  objectType: calendarEvent,
  apiName: "save-calendar-event",
  displayName: "予定を保存する",
  description: "yotei.event.save → CalendarEvent. Save or update a local calendar event.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    eventId: { customParameterType: "string", required: true },
    title: { customParameterType: "string", required: true },
    scheduledAt: { customParameterType: "timestamp", required: true },
    durationMinutes: { customParameterType: "integer", required: true },
    status: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["scheduled", "cancelled"]),
    },
    actorKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human", "agent"]),
    },
    updatedAt: { customParameterType: "timestamp", required: true },
  },
});

export const proposeScheduleChange = defineCreateObjectAction({
  objectType: scheduleProposal,
  apiName: "propose-schedule-change",
  displayName: "予定変更を提案する",
  description: "yotei.proposal.create → ScheduleProposal. Propose a schedule slot pending human confirmation.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    proposalId: { customParameterType: "string", required: true },
    eventId: { customParameterType: "string", required: true },
    summary: { customParameterType: "string", required: true },
    proposedAt: { customParameterType: "timestamp", required: true },
    decision: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["pending"]),
    },
    actorKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human", "agent"]),
    },
  },
});

export const confirmScheduleProposal = defineCreateObjectAction({
  objectType: scheduleProposal,
  apiName: "confirm-schedule-proposal",
  displayName: "予定提案を確定する",
  description: "yotei.proposal.confirm → ScheduleProposal. Human-only confirmation of a schedule proposal.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    proposalId: { customParameterType: "string", required: true },
    eventId: { customParameterType: "string", required: true },
    summary: { customParameterType: "string", required: true },
    proposedAt: { customParameterType: "timestamp", required: true },
    decision: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["confirmed", "rejected"]),
    },
    actorKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human"]),
    },
  },
});

export const setReminderRule = defineCreateObjectAction({
  objectType: reminderRule,
  apiName: "set-reminder-rule",
  displayName: "リマインダーを設定する",
  description: "yotei.reminder.set → ReminderRule. Configure an agenda reminder lead time.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    ruleId: { customParameterType: "string", required: true },
    eventId: { customParameterType: "string", required: true },
    label: { customParameterType: "string", required: true },
    leadMinutes: { customParameterType: "integer", required: true },
    enabled: { customParameterType: "boolean", required: true },
    actorKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human", "agent"]),
    },
  },
});

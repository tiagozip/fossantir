# SchedulerSuggestionService

`POST /scheduler/api/scheduler-suggestion/suggest-cron-expression` computes a Quartz cron expression from common English intervals, daily times, weekdays, weekends, named weekdays, and monthly schedules. It validates the computed expression with the scheduler's existing cron parser and rejects unsupported or invalid descriptions rather than returning a canned schedule. The focused test asserts both noon and midnight conversions; the trace records input-derived compute.

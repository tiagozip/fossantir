import { validateCron } from "../lib/cron";
import { json, type Service } from "../router";

const prefix = "/scheduler/api/scheduler-suggestion";
export const suggestCron = (description: string) => {
 const text = description.trim().toLowerCase();
 const every = text.match(/^every (\d+) (minutes?|hours?)$/);
 if(every) {
  const interval = Number(every[1]);
  const max = every[2].startsWith("minute") ? 59 : 23;
  if(interval < 1 || interval > max) return undefined;
  return every[2].startsWith("minute") ? `0 0/${interval} * * * ?` : `0 0 0/${interval} * * ?`;
 }
 if(text === "every minute") return "0 * * * * ?";
	if (text === "hourly" || text === "every hour") return "0 0 * * * ?";
	const monthly = text.match(
		/^(?:monthly|every month)(?: on day (\d{1,2}))?(?: at (\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?$/,
	);
	if (monthly) {
		const dom = Number(monthly[1] ?? 1);
		const rawHour = Number(monthly[2] ?? 0);
		const minute = Number(monthly[3] ?? 0);
		if (
			dom < 1 ||
			dom > 31 ||
			minute > 59 ||
			rawHour > 23 ||
			(monthly[4] && (rawHour < 1 || rawHour > 12))
		)
			return undefined;
		const hour = monthly[4]
			? (rawHour % 12) + (monthly[4] === "pm" ? 12 : 0)
			: rawHour;
		return `0 ${minute} ${hour} ${dom} * ?`;
	}
	const match = text.match(
		/^(daily|every day|weekdays|weekends|every (?:weekday|weekend)|(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?|every (monday|tuesday|wednesday|thursday|friday|saturday|sunday))(?: at (\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?$/,
	);
	if (!match) return undefined;
	const rawHour = Number(match[4] ?? 0);
	const minute = Number(match[5] ?? 0);
	if (
		minute > 59 ||
		rawHour > 23 ||
		(match[6] && (rawHour < 1 || rawHour > 12))
	)
		return undefined;
	const hour = match[6]
		? (rawHour % 12) + (match[6] === "pm" ? 12 : 0)
		: rawHour;
	const dayName = match[2] ?? match[3];
	const day =
		match[1] === "weekdays" || match[1] === "every weekday"
			? "MON-FRI"
			: match[1] === "weekends" || match[1] === "every weekend"
				? "SAT,SUN"
				: dayName?.slice(0, 3).toUpperCase();
	return day ? `0 ${minute} ${hour} ? * ${day}` : `0 ${minute} ${hour} * * ?`;
};

export default {
 name:"scheduler-suggestion", prefix,
 async handle({method,path,body}) {
  if(method !== "POST" || path !== `${prefix}/suggest-cron-expression`) return undefined;
  const request = await body();
  const expression = typeof request?.description === "string" ? suggestCron(request.description) : undefined;
  if(!expression || validateCron(expression)) return json({errorCode:"INVALID_ARGUMENT",errorName:"Default:InvalidArgument",parameters:{description:request?.description}}, {status:400});
  return json({cronExpression:expression});
 }
} satisfies Service;

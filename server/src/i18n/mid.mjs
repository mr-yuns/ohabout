// "Tomorrow 1:03 PM" in the middle of an English sentence reads "tomorrow 1:03 PM" (same for Today, Yesterday and Just now).
export const mid = (when) => String(when ?? '').replace(/^(?:Today|Tomorrow|Yesterday|Just now)\b/, (day) => day.toLowerCase());

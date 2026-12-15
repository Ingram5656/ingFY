export type PageId = "look" | "lyrics" | "desktop" | "lights" | "island" | "chat" | "sleep" | "spotify" | "general";
export let lastPage: PageId = "look";
export function openSettingsPage(id: PageId) { lastPage = id; }

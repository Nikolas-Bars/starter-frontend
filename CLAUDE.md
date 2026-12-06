# Kolyansburg Web

Vue 3 + Vite + TypeScript SPA of Kolyansburg, a family messenger (https://call-yansburg.com), for the API in
`../starter-backend`. Router, Pinia, Vitest, oxlint + ESLint, Prettier (no semicolons, single quotes, width 100).
The product name is in `index.html` `<title>`; icons are `public/favicon.svg` (the source mark),
`favicon.ico` and `apple-touch-icon.png`.

## Conventions

- Components: `<script setup lang="ts">`, typed `defineProps`/`defineEmits`/`defineModel`, scoped styles.
- Shared UI lives in `src/components/ui/Base*.vue`; feature components in `src/components/{feature}/`;
  route pages in `src/views/*View.vue` (lazy-loaded in the router).
- All HTTP goes through `src/api/http.ts` (`http.get/post`); one file per backend module in `src/api/`.
  The backend always answers `{status, message, data, errors}` — `request()` returns `data` or throws
  `ApiError(message, status, errors)`.
- Backend response types live in `src/types/api.ts` and mirror the API resources.
- Interface language: `src/i18n/locale.ts` (`SUPPORTED_LOCALES`, a subset of the backend's
  `app.supported_locales`). Before sign-in it comes from localStorage or the browser; after it, from
  the profile (`user.locale`, applied by `useAuthStore`), changed via `usersApi.updateLocale()`.
  `request()` sends it as `Accept-Language`. UI strings go through vue-i18n (`src/i18n/locales/{ru,vi}.json`, `t()`).
- Auto-translation: a message carries `body` (original), `body_locale` and `translations`
  (`{locale: text}`, arrives as `[]` over WebSocket when empty). Read what to show only through
  `src/utils/chatTranslation.ts` (`displayBody` / `translatedBody`, for the current locale); the bubble
  shows the translation with a "show original" toggle. A translation arrives later as
  `chat.message_translated`; an edit clears it until a new one comes. The per-chat
  `translation_note` (who the people are to each other) is edited in `ChatTranslationNote.vue`.
- No secrets in the frontend: everything `VITE_*` ends up in the public bundle. LLM keys for
  translation live only on the backend.
- Form submission state goes through `useFormSubmit()`; show `fieldError('field')` under inputs and
  `message` in `FormAlert`.
- Auth state only in `useAuthStore`; access rules via route `meta.requiresAuth` / `meta.guestOnly`.
- Video calls: `useCallStore` is the only owner of call state. It drives `SignalingSocket`
  (`src/realtime/socket.ts`, protocol types in `src/types/call.ts` mirror the backend `MessageRouter`)
  and `usePeerConnection()` (WebRTC). `IncomingCallModal` and `CallWindow` are mounted globally in
  `App.vue`, which connects the socket whenever an auth token exists. The socket never puts the
  access token in its URL: before every (re)connect it trades it for a one-time ticket
  (`POST /api/calls/ws-ticket`).
- The peer connection always negotiates an audio and a video transceiver plus an `app` DataChannel,
  so camera, device switching and screen sharing work mid-call via `replaceTrack` without
  renegotiation. Over the DataChannel peers exchange `PeerMessage`s: media state (mic/camera/screen)
  and chat. Only the caller restarts ICE; during an active call the store waits
  `RECONNECT_GRACE_MS` for the network or the signaling socket (`call.resume`) before hanging up.
- Side effects of the call phase live in composables mounted in `App.vue`: `useCallSounds()`
  (ringtone/ringback/hang-up beeps synthesized by `CallSounds`, `src/realtime/callSounds.ts`) and
  `useCallAttention()` (blinking tab title, missed-call badge, system notification in background).
  User preferences (silent ringtone, chosen devices) are persisted by `useCallSettingsStore`.
- Messenger: the home route `/` (and `/chats/:id`) is `ChatsView` — `ChatSidebar` (chat list +
  user search by `@username` only) and `ChatThread`. `useChatStore` owns chats and threads;
  it reuses the call socket via `callStore.onServerMessage()` (`chat.message`, `chat.read`, reload
  on `ready`). Sends are optimistic: a pending message (`id: 0`, `pending`) keyed by a UUID
  `client_id` that the backend dedupes, so retries are safe. Read state is a per-member cursor
  (`last_read_message_id`); the thread marks read when opened, on interaction, or on a new message
  while the window is visible and focused. Guests have no chats. Full-height pages set
  `meta.fill`.
- Reactions: one per user per message from the fixed `REACTIONS` set (mirrors the backend
  `ChatReactionEnum`). `chatStore.react()` toggles optimistically and rolls back on error; while a
  request for a message is in flight, `chat.reaction` events for it are ignored so a stale echo
  can't undo the newer choice.
- Editing: «Изменить» in the ⋯ menu while `canEditMessage()` (own text, not forwarded, nothing from others
  after it) puts `ChatComposer` into edit mode (`editing` prop; the draft is set aside and restored);
  `chatStore.editMessage()` is optimistic with rollback, `chat.message_updated` replaces the message.
- The ⋯ button on a message opens copy / forward / edit / delete. `chatStore.forward()` posts to
  `…/messages/forward` and `ChatForwardDialog` routes to the target chat; forwarded messages show
  «Переслано от …» (`forwarded_from`). `chatStore.deleteMessage()` (own non-call messages, after a
  confirm) and `chat.message_deleted` both go through `applyDeleted`, which also swaps the chat
  preview for `last_message`.
- Invite-only registration: `/register` asks for a pasted invite link, `/invite/:code` (`RegisterView`)
  checks it (`invitesApi.show`) and shows the inviter; `RegisterForm` sends `invite_code`
  (`parseInviteCode`). The profile has `InviteLinkCard` (own link, copy/share/rotate) and
  `ChangePasswordForm` (`PUT profile/password`). `AppDownloadLink` (login/register footers) reads
  `/downloads/latest.json` (served by Caddy in prod, absent locally → hidden).
- Administrator: `user.is_root` (only on the current user; set only by hand in the backend database — no UI
  or API changes it). Root sees «Администрирование» in the profile → `/admin` (`AdminView`, route
  `meta.requiresRoot`; `/vpn-access` redirects): search by nick, email or name including themselves
  (`adminApi.searchUsers`), grant/revoke the app's VPN (`api/vpn.ts`), ban/unban (`api/admin.ts`; not for
  root accounts), reset a password (`adminApi.resetPassword` → the temporary password is shown once with a
  copy button; not for root accounts). Admin endpoints return `AdminUser` (email, `is_banned`,
  `invited_by`); root's chat search also matches email and shows it. A banned user's socket is closed with
  4401: `App.vue` then calls `auth.expire()` and goes to the login page with `redirect` (not for link
  guests — recognised by `guestLinkCode` or the page's `allowLinkGuest`), where login answers
  «Аккаунт заблокирован.». `CallLinkCard` and `InviteLinkCard` load/rotate their link and render the shared
  `ShareLinkCard` (show, share, copy, rotate).
- Event journal (always on, off under Vitest): `src/journal/` — `client.ts` (`deviceId()` in localStorage,
  `clientHeaders()`: `X-Device-Id`, `X-Client-Platform: web`, `X-App-Version` from package.json via
  `__APP_VERSION__`; the socket URL also gets `device` and `v`), `journal.ts` (`journal.log(event, data,
  level)`: queue ≤500 events / 300 KB in memory + per-tab localStorage, data ≤2 KB, batches of ≤200 to
  `POST /api/client-events` by raw `fetch` every 30 s, `keepalive` on hide, on `online`, backoff on errors;
  never throws), `lifecycle.ts` (`app.start`, `app.state`, `net.change`, `js.error`). Instrumented: every
  `request()` and upload (`http`, path via `journalPath()` — no query, invite/call-link codes → `{code}`),
  `SignalingSocket` (`ws.*`), `useAuthStore` (`auth.*`; `expire(reason, details)` records why), `useCallStore`
  (`call.*`). Never log message texts, passwords, tokens, tickets, codes or emails (keys like that are also
  redacted). Root views it at `/admin/events` and `/admin/users/:id/events` (`AdminEventLogView`,
  `adminApi.eventLog`, one-line summaries in `utils/eventLog.ts`).
- Avatars: `ProfileView` uploads/removes via `usersApi.updateAvatar/deleteAvatar` (FormData);
  `BaseAvatar` shows `avatar_url` and falls back to initials.
- Folders (`useChatFoldersStore`) are private to the user: tabs above the list, the folder menu
  in the thread header, the manager `<dialog>` (`managerOpen`). A folder tab pages through
  `GET chats?folder_id=` into the shared `chatStore.chats`; the unread badge is counted locally
  once all of the folder's chats are known, otherwise the server's `unread_chats_count` is used.
  `chat.folders` (from the user's other tabs) triggers a reload.
- Call messages (`type: 'call'`, `call {status, duration_seconds}`) are written by the backend when a
  call ends; `utils/chatCall.ts` labels them from the reader's side (the author is the caller), and
  clicking one calls back. Typing: the composer calls `chatStore.notifyTyping()` (sent over the call
  socket at most every `TYPING_NOTIFY_INTERVAL_MS`); incoming `chat.typing` shows «печатает…» in the
  header and the list for `TYPING_VISIBLE_MS` or until that user's message arrives.
- Attachments: `ChatComposer` collects files (paperclip, paste; `ChatThread` handles drag and drop via
  `composer.addFiles`), records voice with `MediaRecorder` and emits `send(text, files)`.
  `chatStore.send()` puts the optimistic message up at once with local previews (`URL.createObjectURL`),
  then uploads each file through `api/attachments.ts` (`XMLHttpRequest` for progress; `as_file` skips
  compression) and sends `attachment_ids`; on retry already uploaded files are reused. Media arrives as
  `status: 'processing'` and is replaced by the `chat.attachment` event. `ChatAttachments` renders the media
  grid, files and `ChatVoicePlayer`; `utils/chatAttachment.ts` has kinds, sizes and list previews. File URLs
  from the API are relative and signed — resolve them with `apiUrl()` from `api/http.ts`, never add the token.
- In Docker on macOS Vite sometimes misses a file change even with polling; if the served code
  is stale, `docker compose restart web`.
- Styling via CSS variables from `src/assets/main.css`; no hard-coded colors in components.
  Every theme-dependent token is a `light-dark(light, dark)` pair: the system scheme applies by
  default, `useThemeStore` pins it via `data-theme` on `<html>` (an inline script in `index.html`
  applies the saved choice before the first paint). The call window forces `color-scheme: dark`.
- Icons: `BaseIcon` (inline SVG paths, `currentColor`); `BaseButton` accepts `icon`.
- Mobile: page-level breakpoint `@media (max-width: 40rem)`; list rows use container queries
  (`@container (max-width: 30rem)`) to collapse buttons to icons, keeping text in `aria-label`.
- User-facing text lives in `src/i18n/locales/ru.json` (source) and `vi.json`; keep the keys in sync.

## Commands

```bash
make start        # docker build + up on http://localhost:5190
make check        # lint + type-check + test
npm run format    # Prettier; CI runs `prettier --check src/`, and `make check` does not
npm run dev       # without Docker
```

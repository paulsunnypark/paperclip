# HAHA Voice Paperclip Interface Feasibility Spec

## Status

External prototype available; production integration pending. Reviewed: 2026-07-19.

The prototype is not considered complete because it is outside this repository, still lacks a verified Board-authenticated round trip, and has not completed real Google STT/TTS validation.

## Objective

Build a Korean voice interface that lets a board user speak with HAHA company agents through Paperclip's existing issue and comment model.

The system must not create a separate chat authority. Voice interaction is an input/output layer over:

- company agents
- issues
- comments
- agent wakeups
- recent agent responses

## Feasibility

Implementation is feasible with the current Paperclip API.

Paperclip already provides the required control-plane primitives:

- list HAHA company agents
- create a new issue assigned to an agent
- wake an assigned agent
- add comments to an issue
- read recent comments from an issue
- read issue state and assignment

The missing work is not Paperclip core behavior. The missing work is an integration layer that connects:

- browser audio capture
- Google Speech-to-Text
- Paperclip issue/comment APIs
- polling or event-driven response detection
- Google Text-to-Speech
- audio playback

There is already an existing prototype at:

`$HOME/.paperclip/instances/default/workspaces/<workspace-id>/voice-exec-mvp`

That prototype is useful as a UI/backend starting point, but it currently uses mock STT/TTS and persona-local mock/LLM responses. It does not yet delegate to Paperclip issues/comments.

## Confirmed Local Context

HAHA company:

- company id: `e53af681-7e5b-4fce-8e26-402dcee1d42e`
- name: `HAHA`
- issue prefix: `HAH`
- status: `active`

Relevant HAHA agents:

| Agent | ID | Role | Adapter | Status |
| --- | --- | --- | --- | --- |
| CEO | `489a2cb5-def8-4a9b-a213-09c8e3532e6e` | `ceo` | `ollama_local` | `idle` |
| CTO | `5c19ddef-4873-4a76-9425-5eb549da0414` | `cto` | `ollama_local` | `idle` |
| CMO | `c5e79e04-6c83-4e1a-abdc-9b13b52a3b4f` | `cmo` | `ollama_local` | `idle` |
| FoundingEngineer | `595ab8bd-479e-4cd7-b4f0-cebe4f833276` | `engineer` | `ollama_local` | `idle` |
| QAWorker | `0627d878-46b9-4812-ae2a-3b5f23debea7` | `qa` | `ollama_local` | `idle` |
| UXDesigner | `f541e40a-39c2-4f21-809f-b81c9013a0c8` | `designer` | `ollama_local` | `idle` |

Current Paperclip server:

- API base: `http://localhost:3100/api`
- deployment mode: authenticated
- unauthenticated API access is rejected

## Required Paperclip Interfaces

### Authentication

External voice programs should use a board API token:

```http
Authorization: Bearer <board-api-token>
Content-Type: application/json
```

Browser-only integration can also use the existing authenticated session with `credentials: include`, but a standalone FastAPI backend should use a board API token stored in an environment variable.

Recommended env vars:

```sh
PAPERCLIP_API_URL=http://localhost:3100/api
PAPERCLIP_BOARD_API_TOKEN=...
PAPERCLIP_COMPANY_ID=e53af681-7e5b-4fce-8e26-402dcee1d42e
```

### Agent Discovery

```http
GET /api/companies/{companyId}/agents
```

Use this to avoid hardcoding agent IDs in the UI. Cache for the browser session, refresh on demand.

### Create A Voice Conversation Issue

```http
POST /api/companies/{companyId}/issues
```

Minimum body:

```json
{
  "title": "음성 대화: CEO에게 질문",
  "description": "사용자 음성 질문 원문 또는 STT 결과",
  "status": "todo",
  "priority": "medium",
  "assigneeAgentId": "489a2cb5-def8-4a9b-a213-09c8e3532e6e"
}
```

Creating an assigned issue queues assignment wakeup. For explicit control, call heartbeat invoke after creation.

### Wake Agent

```http
POST /api/agents/{agentId}/heartbeat/invoke
```

Body:

```json
{
  "reason": "voice_interface",
  "triggerDetail": "manual",
  "payload": {
    "issueId": "{issueId}",
    "source": "haha_voice_interface"
  },
  "idempotencyKey": "voice:{issueId}:initial"
}
```

This returns `202` with a run or `{ "status": "skipped" }`.

### Add Follow-up Comment

```http
POST /api/issues/{issueId}/comments
```

Body:

```json
{
  "body": "사용자의 후속 음성 질문 STT 결과"
}
```

For an existing conversation, comments are the right durable input. Mention syntax may also wake agents, but explicit heartbeat invoke is clearer for voice UX.

### Read Recent Comments

```http
GET /api/issues/{issueId}/comments?order=desc&limit=5
```

Use this for response text selection. Prefer comments where:

- `authorType === "agent"`
- `authorAgentId === selectedAgentId`
- `createdAt > lastUserCommentCreatedAt`

### Get Issue State

```http
GET /api/issues/{issueId}
```

Use this to surface state:

- `status`
- `assigneeAgentId`
- `identifier`
- `updatedAt`
- terminal states: `done`, `cancelled`
- blocked state: `blocked`

## State Machine

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Recording: user starts microphone
  Recording --> Transcribing: audio blob captured
  Transcribing --> DraftReady: Google STT success
  Transcribing --> Error: STT failure
  DraftReady --> IssueCreating: new conversation
  DraftReady --> CommentPosting: existing conversation
  IssueCreating --> AgentWaking: issue created
  CommentPosting --> AgentWaking: comment posted
  AgentWaking --> WaitingForReply: wake accepted or assignment queued
  WaitingForReply --> DisplayingReply: new agent comment detected
  WaitingForReply --> Blocked: timeout or issue blocked
  DisplayingReply --> Synthesizing: Google TTS request
  Synthesizing --> Speaking: audio ready
  Synthesizing --> DisplayingReply: TTS failure; keep text response
  Speaking --> Idle: playback completed or stopped
  Error --> Idle
  Blocked --> Idle
```

## Current Voice UX Contract

The interface must show the STT text before/while it sends that exact text to Paperclip. Agent responses remain visible as text and are also synthesized through Google TTS. Long responses are summarized or capped for speech while the complete source comment remains visible.

Required browser flow:

1. User selects a HAHA Paperclip agent.
2. User starts recording.
3. User presses the recording-complete button.
4. The browser immediately posts the audio blob to `/api/transcribe`.
5. The browser displays the STT result in the "STT 전환 텍스트" card.
6. The browser sends that exact displayed text to `/api/voice/turn` for the selected agent and current conversation issue.
7. When a Paperclip agent comment is detected, the browser displays the complete response text.
8. The backend sends a bounded speech version to Google TTS and the browser plays it.
9. If TTS fails, the conversation remains successful and the text response stays available.

Removed controls:

- manual "transcribe" button
- manual "ask issue/comment" button
- manual developer-only mock controls

Required playback controls:

- stop speech
- replay latest answer
- mute automatic playback

## Conversation Model

Two modes are possible.

### Mode A: One Issue Per Voice Turn

Pros:

- simplest
- each question gets one clear assignee
- good audit trail

Cons:

- many small issues
- weaker continuity

Use for MVP if reliability matters more than conversational continuity.

### Mode B: One Issue Per Agent Conversation

Pros:

- natural conversation thread
- fewer issues
- comments map cleanly to turns

Cons:

- requires reply filtering
- long threads need bounded polling

Recommended for the target product. Start a conversation issue per selected agent, then append comments.

## Google STT/TTS Integration Plan

Use Google Cloud client libraries server-side. Do not expose service account JSON or API keys to the browser.

Recommended backend endpoints:

```http
GET /api/personas
POST /api/voice/transcribe
POST /api/voice/conversations
POST /api/voice/conversations/{conversationId}/turns
GET /api/voice/conversations/{conversationId}/events
POST /api/voice/synthesize
```

The voice backend owns Google credentials and Paperclip board token. The browser only talks to the voice backend.

## Security Requirements

- Store `PAPERCLIP_BOARD_API_TOKEN` server-side only.
- Store `GOOGLE_APPLICATION_CREDENTIALS` server-side only.
- Do not persist raw audio unless explicitly enabled.
- Log request IDs and issue IDs, not full credentials.
- Redact Authorization headers and service account paths in logs.
- Add rate limits for STT/TTS endpoints.
- Add max audio duration and max text length.

## Cost Controls

Initial guardrails:

- maximum audio duration per turn: 60 seconds
- maximum TTS characters per turn: 3000
- maximum turns per session: configurable, default 20
- daily soft cap in local config
- fail closed when Google credentials are missing or quota errors occur

The existing mock mode should remain available for local testing.

## Response Detection Strategy

MVP can poll:

```http
GET /api/issues/{issueId}/comments?order=desc&limit=10
```

Polling interval:

- 2 seconds for first minute
- 5 seconds after first minute
- timeout after 5 minutes unless issue is still active and user chooses to continue

Future improvement:

- use Paperclip live events if a stable issue-comment event stream is available
- or add a small backend-side SSE stream that polls Paperclip and emits normalized voice events

## Main Risks

| Risk | Severity | Mitigation |
| --- | --- | --- |
| Auth token handling | High | backend-only token, no browser exposure |
| Voice UX waiting on async agents | High | clear waiting states, timeout, read latest partial status |
| Duplicate wakeups | Medium | idempotency keys per issue/turn |
| Reply attribution ambiguity | Medium | filter by selected `authorAgentId` and created timestamp |
| Google quota/cost overrun | Medium | duration, text, turn, and daily caps |
| Mock MVP mistaken for real STT/TTS | Medium | explicit mode indicator |
| Paperclip not designed as chat | Medium | preserve issue/comment authority |

## Analysis Plan

1. Validate authentication path
   - Create or obtain board API token.
   - Confirm `GET /api/companies`, `GET /api/companies/{companyId}/agents`.
   - Confirm token is not exposed to browser.

2. Validate issue/comment control loop
   - Create test issue assigned to CEO.
   - Wake CEO with idempotency key.
   - Poll comments until agent response appears.
   - Add follow-up comment and repeat.

3. Validate existing voice MVP reuse
   - Keep FastAPI shell if acceptable.
   - Replace mock persona chat with Paperclip issue/comment calls.
   - Keep mock STT/TTS for offline tests.

4. Validate Google STT/TTS
   - Add dependencies after credential approval.
   - Confirm Korean STT with short `audio/webm` browser recordings.
   - Confirm Korean TTS voice, output format, browser playback.

5. Define UX contract
   - Agent selector from live Paperclip agent list.
   - Conversation selector/history from issues created by voice interface.
   - Visible states: recording, transcribing, posting, waiting, speaking, blocked, error.

6. Define verification
   - Unit test Paperclip client request construction.
   - Mock Google STT/TTS tests.
   - Mock Paperclip API flow test for issue creation/comment polling.
   - Manual E2E with one real HAHA agent.
   - Optional real Google STT/TTS smoke after credentials.

## Implementation Phases

### Phase 0: Approval And Secrets

Inputs:

- board API token
- Google project/API enablement decision
- service account JSON path or ADC setup

Output:

- `.env` or service config with backend-only secrets

### Phase 1: Paperclip Client

Add a small typed client:

- `list_agents`
- `create_issue`
- `invoke_agent`
- `add_comment`
- `list_comments`
- `get_issue`

No STT/TTS changes yet.

### Phase 2: Voice Backend Conversation API

Add conversation endpoints that map voice turns to Paperclip issues/comments.

Output shape should be UI-friendly:

```json
{
  "conversationId": "HAH-212",
  "issueId": "uuid",
  "agentId": "uuid",
  "state": "waiting_for_reply"
}
```

### Phase 3: Google STT/TTS

Implement real providers behind existing mock interfaces.

### Phase 4: Frontend Flow

Replace persona-local response generation with:

- record
- transcribe
- submit turn
- wait for agent comment
- synthesize
- play

### Phase 5: Hardening

- rate limits
- timeout controls
- error messaging
- logs
- runbook update
- tests

## Acceptance Criteria

- User can select CEO, CTO, CMO, FoundingEngineer, QAWorker, or UXDesigner from live Paperclip data.
- User can speak Korean into the browser.
- Backend transcribes Korean speech through Google STT or mock provider.
- Backend creates a Paperclip issue or comment assigned to the selected agent.
- Selected agent is woken or assignment wakeup is queued.
- Backend detects the latest selected-agent comment.
- Browser displays the exact STT text that is sent to Paperclip.
- Browser displays the selected agent response as text and plays a bounded Google TTS version.
- TTS failure does not discard or duplicate the Paperclip response.
- Paperclip remains the durable source of truth for conversation state.
- No Paperclip board token or Google credential is exposed to browser JS.

## Recommendation

Proceed after credentials and code ownership are resolved.

Move the existing `voice-exec-mvp` into a versioned repository package or explicitly maintain it as a separate repository. Change its core model from persona-local chat to Paperclip-backed issue/comment conversation. Keep mock providers for tests, but production completion requires real Google Korean STT/TTS and a Board-authenticated HAHA agent round trip.

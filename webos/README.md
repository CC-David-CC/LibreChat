# Using AI Chat and WordCraft on ksu.codes

| What you want to do | What you need | Where your work goes |
| --- | --- | --- |
| Type and edit directly in WordCraft | Anyone can open **APPs → Office → WordCraft** | Guest saves are temporary and belong to the current tab. Register in that tab before leaving to keep your files. |
| Save a document and reopen it on another device | Sign in to the same WebOS account on both devices | Save to your account’s **Files**, then open the document from there. |
| Ask local Qwen to write or revise a document | Open **APPs → Office → AI Chat** from a signed-in WebOS desktop | Your account keeps the conversation. Documents you ask Qwen to save appear in **Files → Documents**. |

## Try WordCraft as a guest

Open the [WebOS desktop](https://ksu.codes/), choose **APPs → Office → WordCraft**, and type in the document. Use **Save As** and give it a name. The bottom bar confirms the scope of the save, for example, **Saved in this tab: Documents/Garden meeting.docx**.

![WordCraft with a guest’s three-line meeting note and the temporary save confirmation in the bottom bar](screenshots/wordcraft-guest.png)

## Create a document in AI Chat and revise it twice

1. Sign in on the [WebOS desktop](https://ksu.codes/) and open **APPs → Office → AI Chat**. WebOS signs you into LibreChat automatically. Each completed Qwen reply costs **1 CC** with zero transfer fee. Reopening a conversation is free.
2. Start a chat and send “Create and save a WordCraft document named Aster Letter.docx. Invite Jordan to a picnic on July 12 and sign it Robin.” Look for **Saved to My Files** and **Open in WordCraft**.
3. In the same conversation, send “Change the date to July 15 and save the same file.” You can revise it again before opening WordCraft. Try “Add a sentence asking Jordan to bring a blanket and save it again.”
4. Click **Open in WordCraft** on either reply. You can also close Chat and reopen **Files → Documents → Aster Letter.docx**. The original file should contain both revisions. You can type another edit directly in WordCraft and save it.

![A reply confirming the save to Documents/Aster Letter.docx and showing the revised July 15 invitation](screenshots/saved-letter.png)

![A report in AI Chat with its saved reply, WordCraft link and conversation file controls](screenshots/report-desktop.png)

## Work with a file you already have

Open **Files in this chat → Add from My Files** and select a DOCX, TXT, or Markdown file. **Read** starts on. Turn on **Edit** to allow changes to the original. **Remove from chat** revokes future access and keeps the original in My Files. Earlier quotes remain in the conversation.

To watch a revision, open the same saved DOCX in WordCraft in a second WebOS tab. If the editor has no unsaved changes, it shows the revision after AI Chat saves it. If you have already started typing in WordCraft, the editor keeps your draft and shows a newer-revision notice.

![The revised pond report opened from the same conversation on a Moto G phone](screenshots/report-phone.png)

## Qwen settings and conversation length

New chats use the 400,000-token Qwen worker on llm-49. The context meter shows the available input budget after reserving the chosen output allowance and a 1% margin for tokenization differences and WebOS tools. A conversation with its own smaller **Max Context Tokens** setting keeps that limit. Clear the field to use the model default.

The default sampler uses temperature **0.7**, top-p **0.8**, top-k **20**, min-p **0**, presence penalty **1.5**, frequency penalty **0**, and repetition penalty **1**. Thinking stays off. You can change temperature, top-p, presence penalty, frequency penalty, or the output limit under **Advanced**.

Under **Advanced**, open the context meter and choose **Compact context** to summarize prior messages. The original messages remain visible. Files and permissions stay attached to the conversation. Each completed compaction costs **1 CC**. When a long conversation automatically compacts before an answer, compaction and the answer each cost 1 CC with zero transfer fee.

## For maintainers

The [WebOS app launcher](app.mjs) handles signed-in launch and the file picker. The [LibreChat configuration](ai-chat.yaml) defines the local Qwen endpoint. The [WebOS deployment and test notes](https://github.com/CC-David-CC/WebOS/blob/webos/ai-chat-live/deploy/AI-CHAT.md) cover session handoff, conversation storage, billing, and browser verification.

## WebOS first-use checks on December 13, 2026

An initial **AI Chat is unavailable** page can be retried without launching a
second chat session. The button loads the opening page once. It never repeats
a prompt. File controls wait until the embedded editor is available. If a
later navigation fails, check your draft before leaving the window.

The local test used a synthetic conversation, account grants and inference
responses. It checked a failed launch, a manual retry, a slow editor, file
selection, sharing failures, permission changes, recall and removing access
while keeping the source. No paid generation was sent. There were no registered
WebOS desktop commands for this integration. The check depends on the
embedded composer retaining its existing `text-input` marker.

The local WebOS checks used Chromium 141 with an Intel UHD 620 and with
SwiftShader software rendering at 390 and 1366 CSS pixels. An 820 pixel
layout ran in software. Touch was emulated. Physical phones and assistive
technology still need separate trials.

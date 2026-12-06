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
2. Start a chat and send “Create and save a WordCraft document named Aster Letter.docx. Invite Jordan to a picnic on July 12 and sign it Robin.” Look for the saved path in the reply.
3. In the same conversation, send “Change the date to July 15 and save the same file.” You can revise it again before opening WordCraft. Try “Add a sentence asking Jordan to bring a blanket and save it again.”
4. Close AI Chat. Open **Files → Documents → Aster Letter.docx** in WordCraft. The original file should contain both revisions. You can type another edit directly in WordCraft and save it.

![A reply confirming the save to Documents/Aster Letter.docx and showing the revised July 15 invitation](screenshots/saved-letter.png)

## Work with a file you already have

In the AI Chat toolbar, choose **Reference WebOS File** to ask questions about a file, or **Edit WebOS File** to let Qwen change and save the original. Select a DOCX, TXT, or Markdown file from your account’s Files, then type your request and send it. The selection applies to that conversation.

![The Reference WebOS File and Edit WebOS File buttons above the Qwen composer](screenshots/ai-chat-composer.png)

To watch a revision, open the same saved DOCX in WordCraft in a second WebOS tab. If the editor has no unsaved changes, it shows the revision after AI Chat saves it. If you have already started typing in WordCraft, the editor keeps your draft and shows a newer-revision notice.

## Qwen settings and conversation length

New chats use the 400,000-token Qwen worker on llm-49. The context meter shows the available input budget after reserving the chosen output allowance and a 1% margin for tokenization differences and WebOS tools. A conversation with its own smaller **Max Context Tokens** setting keeps that limit. Clear the field to use the model default.

The default sampler uses temperature **0.7**, top-p **0.8**, top-k **20**, min-p **0**, presence penalty **1.5**, frequency penalty **0**, and repetition penalty **1**. Thinking stays off. You can change temperature, top-p, presence penalty, frequency penalty, or the output limit under **Parameters**.

To shorten the history sent to Qwen, open the context meter and choose **Compact context**. It produces a summary. The original messages stay visible when you scroll back. Manual compaction uses one completed Qwen reply and costs **1 CC**. The current WordCraft integration carries file revision receipts in message history. If a later turn loses track of a file after compaction, select the original again with **Edit WebOS File**.

When the meter says **Context window is filling up**, use manual compaction before sending another long turn. In this release, automatic compaction can settle the summary charge and then show a 409 on the requested answer.

## For maintainers

The [WebOS app launcher](app.mjs) handles signed-in launch and the file picker. The [LibreChat configuration](ai-chat.yaml) defines the local Qwen endpoint. The [WebOS deployment and test notes](https://github.com/CC-David-CC/WebOS/blob/webos/ai-chat-live/deploy/AI-CHAT.md) cover session handoff, conversation storage, billing, and browser verification.

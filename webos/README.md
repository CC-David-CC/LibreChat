# Using AI Chat and WebOS apps on ksu.codes

For [Python Notebook and Terminal (ARM64)](https://github.com/CC-David-CC/open-webui/blob/webos/craft-live/webos/USING-OPENVIKING.md#use-python-notebook-or-terminal-arm64), choose one window in **Tools** in a saved conversation without attachments. Ask for a single action with each message. Try “Run the selected cell.” Then “Read the cell output.” Use **Stop** to disconnect. Programs already started may keep running.

Open **Sources and tools** on the right in a wide chat or above the conversation on small screens. The [OpenViking guide](https://github.com/CC-David-CC/open-webui/blob/webos/craft-live/webos/USING-OPENVIKING.md) explains document search, two sample files, Assistant and permissions for the two WebOS chat apps. AI Chat uses **My Files** and keeps its own conversation history.

## Work in an open editor

Type `/open wo`, choose **WordCraft** and confirm **Open**. The list is filtered on your device. In a saved AI Chat conversation, choose **Sources and tools**, **Tools**, then **Ask to use apps**. Choose one window under **Live editing** and check the filename. That chat can read and change the document without asking at every step. Only share documents you are comfortable sending to the model.

AI Chat takes one editor action per request. Try “Insert the words Garden Party at the cursor in WordCraft.” Then ask “Read the WordCraft document.” Use **View** to take over, **Back to chat** on a phone and **Undo** or **Redo** for changes by you or chat. Choose **Stop** when finished. Use **Save** in the editor and check the CC receipt above the chat.

GridCraft works with small cell ranges and can AutoSave a saved workbook. PdfCraft supports page navigation and rotation. See [editor capabilities](https://github.com/CC-David-CC/WebOS/blob/webos/craft-live/docs/craft-editor-control.md). Stop live editing before trying the separate AI Chat file creation workflow below.

| What you want to do | What you need | Where your work goes |
| --- | --- | --- |
| Type and edit directly in WordCraft | Anyone can open **APPs → Office → WordCraft** | Guest saves are temporary and belong to the current tab. Register in that tab before leaving to keep your files. |
| Save a document and reopen it on another device | Sign in to the same WebOS account on both devices | Save to your account’s **Files**, then open the document from there. |
| Ask local Qwen to write or revise a document | Open **APPs → Office → AI Chat** from a signed-in WebOS desktop | Your account keeps the conversation. Documents you ask Qwen to save appear in **Files → Documents**. |

## Try WordCraft as a guest

Open the [WebOS desktop](https://ksu.codes/), choose **APPs → Office → WordCraft**, and type in the document. Use **Save As** and give it a name. The bottom bar confirms the scope of the save, for example, **Saved in this tab: Documents/Garden meeting.docx**.

![WordCraft with a guest’s three-line meeting note and the temporary save confirmation in the bottom bar](screenshots/wordcraft-guest.png)

## Create a document in AI Chat and revise it twice

1. Sign in on the [WebOS desktop](https://ksu.codes/) and open **APPs → Office → AI Chat**. WebOS signs you into LibreChat automatically. Open the CC meter above the conversation to see token prices and receipts. A reservation covers the requested limit. The receipt reflects actual usage.
2. Start a chat and send “Create and save a WordCraft document named Aster Letter.docx. Invite Jordan to a picnic on July 12 and sign it Robin.” Look for **Saved to My Files** and **Open in WordCraft**.
3. In the same conversation, send “Change the date to July 15 and save the same file.” You can revise it again before opening WordCraft. Try “Add a sentence asking Jordan to bring a blanket and save it again.”
4. Click **Open in WordCraft** on either reply. You can also close Chat and reopen **Files → Documents → Aster Letter.docx**. The original file should contain both revisions. You can type another edit directly in WordCraft and save it.

![A reply confirming the save to Documents/Aster Letter.docx and showing the revised July 15 invitation](screenshots/saved-letter.png)

![A report in AI Chat with its saved reply, WordCraft link and conversation file controls](screenshots/report-desktop.png)

## Work with a file you already have

Choose **Files** in the menu and select **Add from My Files**. Select a DOCX, TXT or Markdown file. Access starts at **Read only**. Choose **Edit** to let the chat change the original, **Pause** to suspend access, **Resume** to restore read-only access or **Remove** to unshare the file and keep the original. Wait for **Checking…** to finish after changing access. Earlier messages can still include quotes.

To share notes, save the notebook in NoteCraft first. In AI Chat choose **Add from My Files**, pick the `.notecraft` file and enter the numbers of the pages you want to share. Only those selected pages are added, with read-only access. Save later NoteCraft edits before asking about them. If a selected page is removed, remove the notebook from the chat and select pages again. Pause or remove the file to stop future access. Earlier messages may still contain quoted text.

Under **Settings**, **OpenViking search** helps find matching passages. Turning it off still allows a direct read of shared text when it fits. **Saved information** controls your shared Assistant instructions, memories and prompts. A new chat edits AI Chat defaults. In a saved conversation, choices apply to that conversation. Use **Refresh** after edits in another tab. Under **Tools**, enable automatic Calculator or requests for app actions separately. Review each request before approving.

To watch a revision, open the same saved DOCX in WordCraft in a second WebOS tab. If the editor has no unsaved changes, it shows the revision after AI Chat saves it. If you have already started typing in WordCraft, the editor keeps your draft and shows a newer-revision notice.

![The revised pond report opened from the same conversation on a Moto G phone](screenshots/report-phone.png)

## Qwen settings and conversation length

New chats use the 400,000-token Qwen worker on llm-49. The context meter shows the available input budget after reserving the chosen output allowance and a 1% margin for tokenization differences and WebOS tools. A conversation with its own smaller **Max Context Tokens** setting keeps that limit. Clear the field to use the model default.

The default sampler uses temperature **0.7**, top-p **0.8**, top-k **20**, min-p **0**, presence penalty **1.5**, frequency penalty **0**, and repetition penalty **1**. Thinking stays off. You can change temperature, top-p, presence penalty, frequency penalty, or the output limit under **Advanced**.

Under **Advanced**, open the context meter and choose **Compact context** to summarize prior messages. The original messages remain visible. Files and permissions stay attached to the conversation. Compaction is a separate metered request. If the conversation compacts automatically, review both the compaction and the reply in the CC meter.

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

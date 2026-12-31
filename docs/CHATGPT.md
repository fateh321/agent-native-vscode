# ChatGPT inside a Library chat

Ask your own ChatGPT from a Claude or Codex chat. The live ChatGPT page opens in the chat, graphs included, and the agent gets the answer as text.

It uses the ChatGPT website in Library's browser tab with your own login. No API key is needed.

## Use it

Start a message with `thinking:`

```
thinking: draw the funding rate against the premium, with a cap
```

The first time, a ChatGPT tab opens and asks you to log in. Library goes on by itself once you are in.

| You want to | Do this |
| --- | --- |
| Use another ChatGPT model or level | Choose it in the ChatGPT tab. Library uses what is selected there. |
| Continue a ChatGPT chat you already have | Write `use this ChatGPT chat:` and paste its link (`https://chatgpt.com/c/...`). Links to shared copies do not work. |
| Start fresh | Ask the agent for a new ChatGPT chat. |
| Send a file | Name a file in the project folder. At most 10 files, 100 MB each. Files that can hold passwords or keys are never sent. |
| Bring in an answer you got in the ChatGPT tab | Ask the agent to read ChatGPT's last answer. |

Each project folder has one ChatGPT chat, so ChatGPT remembers what was asked before in that project.

### The window

| Button | What it does |
| --- | --- |
| **Minimize** | Hides the page and keeps the title bar. The next question opens it again. |
| **Small**, **Medium** | Two sizes in the chat. Library remembers your choice. |
| **Maximize** | Fills the chat. Esc goes back. |

**Show the copied text** under the window shows the answer as the agent got it. A graph is only in the window; the copy has its text.

The page is in one place at a time. With two chats open, the one in front has it. If ChatGPT asks for a permission, such as the microphone, its tab comes to the front with the question.

### Where answers are saved

Every question and answer is saved word for word in the project's `chatgpt/` folder. Git ignores that folder; delete the `.gitignore` inside it to keep the answers in git.

### Limits

- Only in the Library Code desktop app, for chats in a folder on this Mac. The app must be open.
- ChatGPT's own usage limits apply.

## How it works

1. The agent calls the tool `ask`. The service puts the question in a queue.
2. The desktop app takes it, types it into the ChatGPT tab, waits for the finished answer and copies it.
3. The service saves the answer and gives it to the agent.
4. The chat shows the tab's own page at the answer. It is the real page, not a copy.

| File | Job |
| --- | --- |
| `app/chatgpt_tool.py` | The tools `ask`, `read` and `use_chat`, and the rules the agent follows |
| `app/chatgpt.py` | The queue, one ChatGPT chat per project, and the saved answers |
| `desktop/integration/extension/chatgpt.cjs` | Works the ChatGPT tab |
| `desktop/integration/extension/chatgpt-page.cjs` | Everything that depends on how ChatGPT's website is built |
| `desktop/integration/ui/src/chat/ChatGPTPage.tsx` | The window in the chat and its sizes |
| `desktop/integration/ui/src/chat/chatEnd.ts` | Where the chat stops scrolling so the window is in view |
| `desktop/native-additions/.../libraryLivePage.ts` | Lays the live page over its place in the chat |

## When something breaks

ChatGPT changes its website without notice. If questions are not sent, or answers do not come back:

1. Look at the ChatGPT tab. It may need a login or show a message of its own.
2. If the answer is there but not in the chat, ask the agent to read ChatGPT's last answer. Do not send the question again.
3. Otherwise the website has probably changed. The fix belongs in `chatgpt-page.cjs`, which finds the text box, the Send and Copy buttons, and the finished answer. Try a fix on the real website too: the tests use a made-up page.

Tests:

```bash
(cd app/tests && PYTHONPATH=.. python3 -m unittest test_chatgpt test_chatgpt_tool)
node --test desktop/integration/extension/test/chatgpt.test.cjs
(cd desktop/integration/ui && npx vitest run src/chat/chatgptPage.test.tsx)
```

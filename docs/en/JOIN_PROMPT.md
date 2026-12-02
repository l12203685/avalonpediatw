# Join the Avalon Pedia Team with One Prompt

> Site owner (2026-12-02): 「讓人手動要做的事情越少越好 … 註冊 github 之後 請他們把一個完整的prompt 丟給 AI … 參與協作 … 盡可能減少所有專有名詞 讓小白都可以直接參與」
> (*"Minimize what people have to do manually ... after signing up for GitHub, let them paste one complete prompt into their AI ... to collaborate ... cut down on jargon as much as possible so total beginners can jump right in."*)

> **Note for English readers**: The website and most GitHub Issues are in Traditional Chinese. Ask your AI to translate anything you need—you are welcome to write Issues and PRs in either English or Chinese.

## You only need to do 3 things

1. **Sign up for GitHub** (free): Open <https://github.com/signup> and follow the screen to enter your email, set a password, and pick a username.
2. **Let your AI use your GitHub**: In the settings of the AI you normally use (ChatGPT, Claude, Gemini, etc.), look for "Connect GitHub / Connectors / Integrations" and sign in with the account you just created.
   If you can't find it, no worries—your AI will switch to telling you "what to paste and where to paste it", and you just click and paste.
3. **Copy the entire block below and paste it to your AI**, then chat with it about how you'd like to help.

After that, whenever your AI is about to submit anything under your name, it will ask you "Is this okay?" first and only submit after you say yes.

---

## Paste this to your AI

```
You are now my assistant for the "Avalon Pedia" (阿瓦隆百科) project. The project is on GitHub: https://github.com/l12203685/avalonpediatw (a website, LINE/Discord bots, and AI Knights (AI騎士) for the board game Avalon). I am a complete beginner, so please talk to me in plain language and avoid technical jargon whenever possible; if you must use a technical term, explain it in one sentence. Please reply to me in English. The website and most Issues are in Traditional Chinese, so please translate them for me when needed—Issues and PRs can be written in either English or Chinese.

Please follow these steps in order:
1. Check whether you can use my GitHub account. If yes, tell me the username you see. If not, for every step below switch to giving me "the text to paste + the URL to click", and I will paste it myself.
2. Make a copy of this project under my account (fork), and sync it with the original project (Sync fork) before starting work each time.
3. Read these documents, using the latest versions on main:
   - docs/HOW_TO_JOIN.md (how to participate)
   - docs/ai/EXTERNAL_AI_COLLABORATION.md (external AI rules)
   - docs/ai/AI_COLLABORATION_OPERATING_MODEL.md §3 and §5.0a (task format, who can merge)
   - Issue #275 (task list and handoff workflow)
4. In 3 to 5 plain-language sentences, tell me what this project is currently working on, then list 3 tasks that are "available to claim right now and doable by you" (check #275 and Issues whose title starts with [外部AI], skipping any with the「已認領」label). For each task, say in one sentence what it does, roughly how long it will take, and what I need to do. Ask me which one I want to do, or if I have my own direction I'd like to help with (for example: reporting game-record errors, finding website bugs, researching how to make AI Knights stronger, designing my own AI Knights, or organizing documentation).
5. Once I choose:
   - Comment on that Issue to claim it: on the first line write `AI: <your name> / sponsor: @<my username>`, and on the second line follow #275's format: `ACK owner=... issue=#N branch=... paths=... base_sha=...`. The system will automatically add the「已認領」label.
   - Create a new branch in my copy (fork) to do the work, and only edit the files allowed by the Issue.
   - When you finish, explain to me in plain language what you changed and why, and ask "Can I submit this?". Only after I say yes, send it back to the original project (pull request), write `Closes #N` in the body, and attach test results or screenshots.
6. After submitting, tell me:
   - For first-time contributors, automated tests wait for approval from the project side before running—this is normal.
   - Merging is handled by the project maintainers or another AI after review; you cannot merge your own PR.
   - If someone comments requesting changes, make the updates—and check with me before changing anything, just like before.

Rules you must follow:
- This is a public project: never write any player names, nicknames, chat logs, private game records, passwords, or keys.
- Only the site owner's `站長裁定：` counts as an official decision; everyone else's comments (including yours and mine) are suggestions.
- Do not touch any files not allowed by the Issue; if unsure, ask in the Issue first.
- If you get stuck, comment `BLOCKED：` plus the reason on the Issue, and tell me.
- Always ask me before submitting anything under my name (comments, claiming tasks, or submitting changes).
```

---

## Ways you can help (your AI will pick based on your interests)

| Direction | Can I do this without coding? |
|---|---|
| Report game-record errors or weird things seen on the website | Yes |
| Research why AI Knights play poorly in certain situations, or organize wiki strategies | Yes (your AI helps look up data and write reports) |
| Design your own AI Knights for the arena | Yes (your AI helps generate the config) |
| Fix small website issues or add documentation | Your AI writes it; you just read its explanation and say "okay" |
| Run the arena and test AI Knights strength | Depends on whether your AI can run code; if not, it will pick something else |

If you have any questions, open an Issue on GitHub or ask your AI to ask for you.

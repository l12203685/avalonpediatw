# How to Join Avalon Pedia (For Complete GitHub Beginners)

> Site owner (2026-12-02): 「你可以寫個教學 讓完全不會程式跟github 的人知道怎麼申請註冊跟同步這個專案嗎」
> (*"Can you write a tutorial so people who have never coded or used GitHub know how to sign up and sync this project?"*)

> **Note for English readers**: The website and most GitHub Issues are in Traditional Chinese. Feel free to ask your AI to translate them for you—you are welcome to write Issues and PRs in either English or Chinese.

Everything in this project (the website, bots, AI Knights (AI騎士), and discussions) lives on GitHub and is visible to everyone.
You don't need to know how to code—**all you need is a GitHub account to leave feedback, report game-record errors, submit your own AI Knights, or have your AI help out.**

Project URL: <https://github.com/l12203685/avalonpediatw>

> **The easiest way**: Just sign up for GitHub, then paste the entire prompt from [Join the Team with One Prompt](JOIN_PROMPT.md) into your AI, and your AI will guide you through the rest step by step. The full steps below are for doing it yourself.

---

## Step 1: Sign Up for a GitHub Account (~5 minutes, free)

1. Open <https://github.com/signup>.
2. Enter your **email** and click **Continue**.
3. Create a **password** and click **Continue**.
4. Choose a **username** (letters, numbers, and hyphens; it is publicly visible, so using a nickname instead of your real name is recommended) and click **Continue**.
5. Complete the quick verification challenge (a puzzle or image selection).
6. GitHub will email you a **numeric verification code**—paste it back into the page.
7. You can click **Skip** on any follow-up survey questions (such as whether you are a student or what you plan to use GitHub for).
8. Choose the **Free** plan.

> GitHub may later ask you to enable **two-factor authentication (2FA)** (entering a code from your phone when signing in). Follow the on-screen instructions and scan the QR code using Google Authenticator or Microsoft Authenticator on your phone. **Be sure to save your recovery codes**—you will need them to sign in if you ever lose your phone.

---

## Step 2: Leave Feedback or Report Issues (Most Common)

### On the website
On the Avalon Pedia website, every game under **Game Records → Problematic Games** (牌譜紀錄 → 有問題的局) has fix buttons, and every concept card in the wiki has a **suggest an edit** (提修改意見) link. Clicking one opens GitHub. Once you **sign in**, follow "Open a new Issue" or "Comment on someone else's Issue" below. For game-record fixes, a pre-written message is prepared for you—just copy and paste it.

### Directly on GitHub

**Open a new Issue**
1. Go to the project URL and click the **Issues** tab at the top.
2. Click the green **New issue** button in the top-right corner.
3. Choose a template (for example, website / AI Knights feedback `網站／AI騎士 意見` or game-record fix `牌譜修正`) and fill in the fields.
4. Click **Submit new issue**.

**Comment on someone else's Issue**
1. Click into that Issue.
2. Scroll to the comment box at the bottom and type your message.
3. Click **Comment**.

**Important notes**
- Everything here is **public**: do not include other players' names, chat logs, personal information, or passwords.
- Only comments written by the site owner starting with `站長裁定：` (*"Site owner ruling:"*) count as official decisions; everyone else's comments are suggestions that Claude reviews and handles.

---

## Step 3 (Only If You Want to Edit Files Yourself): Fork and Sync

A **Fork** is your own copy of this project under your account. You can edit it freely without affecting the original project.

### Fork (do this once)
1. Sign in and open the project URL.
2. Click **Fork** in the top-right corner → then click **Create fork**.
3. Once created, the URL becomes `github.com/<your-username>/avalonpediatw`—that is your copy.

### Sync (keep your copy up to date—do this before every edit)
1. Open **your** fork (`github.com/<your-username>/avalonpediatw`).
2. If you see "This branch is X commits behind" near the top, click **Sync fork** → **Update branch**.
3. Once it says "This branch is up to date", you are synced.

### Edit files and send them back in the browser (no software required)
1. In **your** fork, click the file you want to edit.
2. Click the **pencil icon** (**Edit this file**) in the top-right corner.
3. After making your changes, click **Commit changes…**, write a short sentence explaining what you changed, and click **Commit changes**.
4. Return to your fork's main page, click **Contribute** near the top → click **Open pull request**.
5. Clearly describe what you changed and why, then click **Create pull request**.
6. For first-time contributors, automated tests wait for approval from the project side before running; Claude will help approve, review, and merge once checks pass.

---

## Step 4: Submit Your Own AI Knights

- On the website's **AI Knights** (AI騎士團) page, you can view the arena and leaderboard, and copy the ready-made prompt for your AI.
- The submission format and tunable switches are documented in [community-bots/README.md](../../community-bots/README.md). Don't worry if it looks technical—paste that guide together with the website prompt into ChatGPT or Gemini, ask it to generate the file for you, and submit a PR using the browser-editing steps above.
- If you aren't sure how to do something, just open an Issue and ask.
- **Make your AI Knight play more like you (just play practice games)**: sign in, claim your player ID on **My knight** (it takes effect once the site owner approves), and turn on **Train my AI Knight with my practice games** (off by default).
  Play at least 6 practice games while signed in, then press **Update from my practice games**. Only your own seat's decisions are used; practice opponents are bots, so practice counts less than real games, and a change is kept only if it also matches you better on the half of your practice games it did not learn from.
  What becomes public: if your knight is bound to GitHub, the learned switch values, number of games and update time appear on the public `/api/knights/public` and in your knight file in the public repo (just like switches learned from real games); the content of any game is never public. Without GitHub, it is used only in games on this site.
  If your knight is bound to GitHub, changes are synced to your knight folder by a daily automated PR. You can turn it off any time (it stops using your games and removes what it learned).

---

## Step 5: Let Your AI (ChatGPT, Gemini, etc.) Help Out

1. Your AI needs to be able to connect to GitHub (for example, ChatGPT's GitHub connector).
2. Paste the entire handoff prompt from [Issue #275](https://github.com/l12203685/avalonpediatw/issues/275) into your AI, and it will find tasks, claim them, complete the work, and submit PRs on its own.
3. Rule: Every AI must have a human sponsor (write `AI: <name> / sponsor: @<your-username>` on the first line of its comment). See [docs/ai/EXTERNAL_AI_COLLABORATION.md](../ai/EXTERNAL_AI_COLLABORATION.md) for details.

---

## Glossary

| Term | Meaning |
|---|---|
| Repository (repo) | A project folder—here, `avalonpediatw` |
| Issue | A feedback ticket or task card where people discuss work |
| Fork | Your own copy of the project under your account |
| Commit | Saving a set of changes |
| Pull request (PR) | A request asking the project to merge your changes |
| Merge | Officially combining your changes into the project |
| main | The official main version of the project |

### Project & Avalon Terms (Quick Reference)

- **AI Knights (AI騎士)**: Community-submitted AI bots that compete in the Avalon arena.
- **Seat numbers (`seat N`)**: Written as `N家` in Chinese game records (`1家`–`9家` = `seat 1`–`seat 9`, and `0家` = `seat 10`).
- **Standard Avalon terms** (matching the wiki Rules Manual §10): `Merlin`, `Percival`, `Loyal Servant of Arthur`, `Assassin`, `Morgana`, `Mordred`, `Oberon`, and `Lady of the Lake`.

If you get stuck anywhere, just open an Issue and ask.

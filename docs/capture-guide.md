# Recording a network capture

This guide is for the person at the clinic who uses the portal. It takes about five minutes and uses only tools that are already part of your browser.

You will record what the portal sends over the network while you perform one task, save that recording as a file, and send it to us.

## Before you start

- Use **Chrome** or **Edge**.
- Use a **test patient**, not a real one, wherever possible.
- Record **one task per file** (for example, "book an appointment").
- Where you can type a value, type something unmistakable such as `ZZTEST`, and tell us what you typed.

## Steps

1. Log in to the portal and go to the screen where the task starts. Log in before recording, so your password is not in the file.
2. Press **F12** (or **Ctrl+Shift+I**; on a Mac, **Cmd+Option+I**). A panel opens. If the keys do nothing, open the browser menu (⋮) and choose **More tools → Developer tools**.
3. Click the **Network** tab in that panel.
4. Tick the **Keep log** checkbox (called **Preserve log** in some versions).
5. Click the **Clear** button (a circle with a line through it) so the list is empty.
6. Perform the task in the portal, from start to finish, including the final Save or Submit.
7. Straight away, before reloading or moving to another screen, click the **download arrow** (Export HAR) in the Network panel. If a menu opens, choose **Export HAR (sanitized)**. Save the file. The browser keeps the portal's replies only for the screen that is open, so exporting later loses some of them.
8. Send the file to us through your organization's approved channel, along with the test values you typed.

## If something does not work

| Problem | What to do |
|---|---|
| The panel does not open by key or menu | Developer tools are turned off by your IT policy. Ask IT to allow them on your computer. |
| The download is blocked | Right-click any row in the Network list and choose **Copy → Copy all as HAR (sanitized)**. Paste the text into a new text file, save it, and send that file. |
| The list is empty after the task | The panel was opened after the task. Repeat from step 4. |

## What the file contains

The file records the requests the portal made during the task: what was displayed on the screens you visited and everything you typed while recording. The sanitized export removes your login cookie and authorization headers. It does not remove patient information, and it does not remove a password typed during the recording. That is why we ask for a test patient, logging in first, and an approved channel.

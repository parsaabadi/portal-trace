# Recording a network capture

This guide is for the person at the clinic who uses the portal. It takes about five minutes. Nothing is installed, and you only use tools that are already part of your browser.

You will record what the portal sends over the network while you perform one task, save that recording as a file, and send it to us.

## Before you start

- Use **Chrome** or **Edge**.
- Use a **test patient**, not a real one, wherever possible.
- Record **one task per file** (for example, "book an appointment").
- Where you can type a value, type something unmistakable such as `ZZTEST`, and tell us what you typed.

## Steps

1. Log in to the portal and go to the screen where the task starts.
2. Press **F12** (or **Ctrl+Shift+I**; on a Mac, **Cmd+Option+I**). A panel opens.
3. Click the **Network** tab in that panel.
4. Tick **Preserve log**.
5. Click the **Clear** button (a circle with a line through it) so the list is empty.
6. Perform the task in the portal, from start to finish, including the final Save or Submit.
7. In the Network panel, click the **download arrow** (Export HAR). Choose **Export HAR (sanitized)** and save the file.
8. Send the file to us through your organization's approved channel, along with the test values you typed.

## If something does not work

| Problem | What to do |
|---|---|
| F12 does nothing | Developer tools are turned off by your IT policy. Ask IT to allow them for the portal's address. |
| The download is blocked | Right-click any row in the Network list, choose **Copy → Copy all as HAR (sanitized)**, and paste the text into a file or message. |
| The list is empty after the task | The panel was opened after the task. Repeat from step 4. |

## What the file contains

The file records the requests the portal made during the task, including what was displayed on the screens you visited. The "sanitized" export removes your login cookie and authorization headers, but it can still contain patient information from those screens. That is why we ask for a test patient and an approved channel.

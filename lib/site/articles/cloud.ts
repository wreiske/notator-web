import { library, type Guide } from "../types";

export const cloudGuides: Guide[] = [
  {
    slug: "share-a-drive",
    topic: "Cloud & sharing",
    art: "cloud",
    title: "Invite someone to a private drive",
    description:
      "Share your whole song library by email, choose Viewer or Editor and check what your collaborator can do. Use a file link for a single download.",
    keywords:
      "share songs access invite collaborator shared drive library role viewer editor sign in remove privacy link share one file",
    action: library,
    parts: [
      {
        title: "Choose what to share",
        body: "A drive invitation includes all the files in that drive, their available revisions and future uploads. If you need to share just one song, open its **Details and actions** and choose **Create link**. Anyone with that link can download the latest file.",
        table: [
          ["Method", "Who gets access", "What they can do"],
          ["Viewer", "Invited account", "Open, listen, see history and download."],
          ["Editor", "Invited account", "Also save to the drive and restore revisions."],
          ["File link", "Anyone with the URL", "Open and download this file."],
          ["Community", "Public visitors", "Discover a published copy and its description."],
        ],
        note: "Drive members can download songs. Only the owner can invite members, upload into that drive, remove files, publish from the drive or manage its links.",
      },
      {
        title: "Send an invitation",
        body: "Go to [My files](/files), select your own drive and open **Share drive**.",
        steps: [
          "Enter the collaborator’s email. Confirm the spelling and check the rest of the library before proceeding.",
          "Choose **Viewer** for listening or **Editor** for shared work.",
          "Select **Send invitation**. The recipient receives an email with a link to Notator Online.",
        ],
      },
      {
        title: "Open the invitation",
        body: "Sign in with the address that received the invitation. If another account is already open, use the account menu to sign out, then sign in with the invited address. The link identifies the drive and the account determines access.",
        steps: [
          "Open **My files**. Look under **Shared with me** in the drive selector.",
          "Check the drive name and role before opening the song. A viewer can keep a private copy of an edit.",
          "For a rehearsal, open the same file on two devices and follow [the collaboration guide](/guides/collaborate).",
        ],
      },
      {
        title: "Change or remove access",
        body: "Return to **Share drive** on your own drive. Check the role beside the collaborator or choose **Remove**. This ends their drive access. Review any separate file links and public posts as well. A copy they already downloaded remains on their device.",
      },
    ],
    related: ["collaborate", "revision-history", "publish-song"],
  },
  {
    slug: "collaborate",
    topic: "Cloud & sharing",
    art: "listen",
    title: "Play and edit together in two browsers",
    description:
      "Open the same song, share cursors, follow the transport and trade edits with a bandmate. Learn which actions sync live and how to avoid overwriting a take.",
    keywords:
      "live real-time realtime remote sync playback mouse cursors presence simultaneous sessions names play together collaboration delay",
    action: library,
    parts: [
      {
        title: "Open one cloud file",
        body: "Invite your partner to the drive and open the same library entry. A downloaded copy with the same name has its own changes. An editor can save to the shared document. A viewer can listen and follow.",
        steps: [
          "Choose a display name on your profile if you prefer that to your email in a session.",
          "Check the cloud bar. Both players should show the same revision, such as **r3**. Wait for your partner’s name to appear.",
          "Close open edit dialogs and let pending changes save before lining up a passage.",
        ],
      },
      {
        title: "Follow the same passage",
        body: "Turn on **Share cursors** in both windows to see where someone is pointing. A cursor refers to a screen position. Keep similar panels open or call out the pattern and track number as well.",
        steps: [
          "Enable **Sync playback** on the leader’s device and on each participating editor’s device. Viewers choose **Follow playback**.",
          "Have one person start, stop and locate. Each browser makes its own sound. Agree on instrument mappings and tempo before comparing.",
          "Start with a short section. A network delay or a different synth can make the two performances sound different.",
        ],
        note: "Sync sends transport changes. There is no shared audio stream. For a tight instrumental overdub, monitor your own local output.",
      },
      {
        title: "Trade edits without a collision",
        body: "Changes to the saved song travel through revisions. Finish an edit, then wait for **Saved**. Let the other person pick up the new revision before they change the next part.",
        diagram: "versions",
        steps: [
          "One partner opens a bass track, changes a note and saves the editor draft.",
          "Once the cloud bar advances, the second partner checks the new revision and plays the bar.",
          "When both people have a change based on the same revision, keep a copy of the other take before reloading.",
        ],
      },
      {
        title: "If you see Conflicting edits",
        body: "Choose **Download .SON** or **Save a copy** first. **Reload latest** discards local edits and opens the newest saved version. Compare the two takes, then reapply the part you want. [History](/guides/revision-history) shows who saved each available revision.",
      },
    ],
    related: ["share-a-drive", "revision-history", "connect-midi"],
  },
  {
    slug: "revision-history",
    aliases: ["revision control", "version control", "cloud saves", "autosave"],
    topic: "Cloud & sharing",
    art: "cloud",
    title: "Save, compare and restore song revisions",
    description:
      "Turn on cloud saves for a local song, check which revision made it to the drive, restore an earlier take and recover from a conflicting edit.",
    keywords:
      "autosave undo revision history backup restore versions conflict save copy cloud storage reload latest",
    action: library,
    parts: [
      {
        title: "Move a local song into My Files",
        body: "The player’s **Save** command downloads a .SON. For cloud history, sign in and choose **Save to My Files** in the player, or open a song already in your library. An autosaved file shows a revision number in its cloud bar.",
        steps: [
          "Keep the original file on your device as an independent backup.",
          "Finish the edit inside its editor. A piano roll draft, for example, needs to be saved back to the song.",
          "Wait for **Saved** and the revision number to advance before closing the tab.",
        ],
      },
      {
        title: "Read the status",
        body: "A short pause after editing gives the player time to save. The status describes the current song, so check it before switching devices.",
        table: [
          ["Message", "What to do"],
          ["Saving…", "Wait for the drive to confirm."],
          ["Update pending", "Finish your current task so the incoming revision can load."],
          ["Local edits", "You are viewing someone else’s file. Save a copy to keep changes."],
          ["Conflicting edits", "Download your changes before choosing Reload latest."],
          [
            "Sync error",
            "Check your connection and available storage. Use Retry or download a copy.",
          ],
        ],
      },
      {
        title: "Restore an older performance",
        body: "Open **History** and compare author, date, revision and file size. Only the owner and editors can restore. You can download the current song first for a separate comparison.",
        steps: [
          "Wait for pending changes to finish. Choose **Restore** beside an earlier revision.",
          "Choose **Confirm restore**. If you restored revision 2 while revision 7 was current, you should now be on revision 8.",
          "Reopen History and check the source revision. Play the passage you expected to change.",
        ],
        diagram: "versions",
      },
      {
        title: "Know what stays available",
        body: "The drive retains the original upload and the ten most recent revisions, including the current one. Stored versions count toward the owner’s space. Download any milestone you want to keep indefinitely.",
        note: "A file link follows the latest saved version. A published community song stays on the version you selected for publishing.",
      },
    ],
    related: ["upload-son-files", "collaborate", "publish-song"],
  },
  {
    slug: "publish-song",
    topic: "Cloud & sharing",
    art: "disk",
    title: "Publish a song or send a download link",
    description:
      "Share one Notator file, write a public studio note with hardware and production year, and manage links and community listings separately.",
    keywords:
      "share songs by link public songs song page community post publish listing share link hardware year comment download private unpublish visibility",
    action: library,
    parts: [
      {
        title: "Check what is inside the file",
        body: "A visitor can download the complete .SON. Review the Notepad, track names, comments and setup data. Work on a separate copy if you need to remove private notes or patch dumps. Choose music you have permission to share.",
        note: "Opening a community song or file link suppresses automatic transmission of its song SysEx to external MIDI gear. Anyone downloading the file still receives its contents.",
      },
      {
        title: "Share a single file by link",
        body: "Use this path if a friend needs the current file without seeing your library.",
        steps: [
          "In **My files → Library**, find the song and open **Details and actions**.",
          "Choose **Create link**. Copy the generated address and give it only to the intended listeners.",
          "The link follows the latest version. Choose **Revoke** when you want to stop future downloads through that address.",
        ],
      },
      {
        title: "Tell the story of a public song",
        body: "Choose **Publish** from the library. Add the title listeners will recognize and describe the arrangement. The song page can show the original production year, the instruments you used and tags.",
        steps: [
          "Set a public display name on your profile.",
          "Describe what to listen for. A bar number, the entrance of the bass or the intended kit is often more useful than a genre alone.",
          "Review any detected gear. Distinguish instruments you actually used from a later General MIDI substitution. Leave an uncertain year blank.",
          "Check **Publish to Community** and choose **Publish song**. Visit the public listing to confirm the details.",
        ],
      },
      {
        title: "Manage access later",
        body: "Open **My files → My songs** to edit the listing or turn off **Publish to Community**. A published performance stays on its chosen version as you continue to edit the private file. Check any separate download link and drive invitations if you want to restrict access everywhere.",
        note: "Changing visibility cannot recall earlier downloads.",
      },
    ],
    related: ["share-a-drive", "sysex-and-banks", "revision-history"],
  },
];

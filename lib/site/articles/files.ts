import { library, pickSong, type Guide } from "../types";

export const fileGuides: Guide[] = [
  {
    slug: "upload-son-files",
    topic: "Files & recovery",
    art: "disk",
    title: "Upload old .SON files to a private library",
    description:
      "Bring Notator songs from an old computer or a floppy archive into My Files. Upload several songs together or keep a single working copy in your browser.",
    keywords:
      "open old files transfer import songs backup Atari floppy file archive drag drop OTP email private upload size 20 mb price storage",
    action: library,
    parts: [
      {
        title: "Start with the files you have",
        body: "If you have a folder of .SON files, make a separate backup of that folder before sorting it. Two disks can contain different versions with the same filename. Keep the disk folders separate and include the disk number when naming working copies.",
        table: [
          ["What you have", "Where to start"],
          ["One .SON to hear", "Drop it into the player. No upload needed."],
          ["A folder of .SON songs", "Select the files together in My Files."],
          ["A .BON backup", "Open it with the full picker. Save a .SON copy."],
          ["A .ST disk image", "Choose a song from the disk in the full picker."],
        ],
        note: "If you have physical media, first copy the files or make a disk image with equipment that can read that disk. A browser cannot read a floppy sitting in an unconnected Atari. See [working with disk images](/guides/atari-disk-images).",
      },
      {
        title: "Create your library",
        body: "Open [My files](/files) and select **Continue with email**. The first successful sign-in creates the account. Use the newest six-digit code sent to that address within five minutes.",
        steps: [
          "Select your own drive, then **Library**. A drive someone shared with you is a different collection.",
          "Choose **Upload songs** and select one or more .SON files. On desktop you can also drop files into the library.",
          "Wait for the upload indicators to finish. Check the filenames and sizes, then open one and confirm you can hear it.",
        ],
        diagram: "drive",
      },
      {
        title: "Keep new edits in the same place",
        body: "Open the song from **My files** to work on its cloud version. Look for **Saved** and a revision number. If you already opened a local file in the player, choose **Save to My Files** to create a private working copy instead.",
        note: "An upload starts outside the public community. Anyone you have invited to the entire drive can see it. Review **Share drive** before uploading personal material.",
      },
      {
        title: "Plan around the storage limit",
        body: "A free account includes 20 MB across your stored songs and versions. Each separate upload uses space. A single upload can be at most 20 MB, even on a larger plan.",
        steps: [
          "Check the storage meter in My Files if a batch stops. Retry only the files that failed.",
          "If you need more space, check the upgrade control in My Files for the current offer. Keep local downloads of important versions.",
          "For the source disk’s dates, use a catalog from the original disk when available. A browser upload can only pass along the modification time reported by the device.",
        ],
      },
    ],
    related: ["transfer-floppies", "search-library", "share-a-drive"],
  },
  {
    slug: "atari-disk-images",
    topic: "Files & recovery",
    art: "disk",
    title: "Open an Atari .ST disk or .BON backup",
    description:
      "Read a Notator floppy image locally, choose a song inside it and save a separate .SON copy. Learn where original dates come from and when to scan for lost files.",
    keywords:
      "open mount Atari floppy disk .st image .bon backup restore import disk drive deleted files DOS FAT copy floppy transfer",
    action: pickSong,
    parts: [
      {
        title: "Preserve the disk first",
        body: "Label the original media and keep a duplicate of the image. If the operating system asks to format an old disk, cancel. Work from an existing .ST image or copy the original files using a drive that can read the disk.",
        note: "The picker expects a raw .ST image. Extract compressed archives first. Changing a ZIP or compressed image’s extension won’t turn it into a raw disk.",
      },
      {
        title: "Read a named song",
        body: "Use the [full file picker](/player?open=1). From an open song, choose **File → Load .SON File**. The smaller drop area on the start screen accepts individual .SON files.",
        steps: [
          "Save the current document if you’re in the middle of an edit. Choose one .ST image.",
          "Read the directory list. Look at the folder, filename, track count, note count and size. Check for damaged tracks or setup data before choosing a version.",
          "Open the song and listen in Arrange or Pattern mode. Choose **File → Save .SON File** and give the download a name that identifies the source disk.",
        ],
        note: "Scanning leaves the image on your device. Choosing a song inside an image opens a local copy even if the cloud upload option was previously selected.",
      },
      {
        title: "Compare a backup",
        body: "Choose the .BON file in the same picker. It opens as a .SON copy. Check the last bars, track names and arrangement against the main song. A larger file or a later timestamp alone can’t tell you which take you meant to keep.",
        steps: [
          "Name one download with the disk number and another with a backup suffix.",
          "If the disk shows a modification date, record it with your notes. Old disk clocks have no time zone and the creation date may be missing.",
          "To keep the chosen version online, use **Save to My Files**.",
        ],
      },
      {
        title: "If the directory comes up empty",
        body: "Choose **Search for lost songs** to examine unused clusters. You may find previous versions, incomplete tracks or pairs of notes with no original filename. Compare each result by ear. Follow [the recovery guide](/guides/recover-damaged-songs) before replacing anything.",
      },
    ],
    related: ["recover-damaged-songs", "upload-son-files", "transfer-floppies"],
  },
  {
    slug: "recover-damaged-songs",
    topic: "Files & recovery",
    art: "disk",
    title: "Recover a missing or damaged Notator song",
    description:
      "Compare the original, backup, recovered and notes-only copies from an Atari disk. Keep a readable track when the end of the file is damaged.",
    keywords:
      "recover files repair missing deleted unreadable damaged broken corrupt disk backup recovered .ST .BON notes only cluster folder search lost songs",
    action: pickSong,
    parts: [
      {
        title: "Look for intact copies",
        body: "Open the .ST image in the [full picker](/player?open=1). Try the named .SON and any .BON backup. A missing tail on one track can coexist with a complete arrangement and many usable tracks. Keep every candidate in a separate file until you have compared them.",
      },
      {
        title: "Run a local scan",
        body: "Choose **Search for lost songs** under the disk directory. Results without a known filename use a cluster number. They can be duplicates or different drafts.",
        table: [
          ["Label", "What to check"],
          ["Song or Backup", "Start with these named entries."],
          ["Recovered chain", "A surviving chain of disk clusters may still hold a song."],
          ["Recovered file", "Check every section of this candidate for gaps."],
          ["Notes only", "Try Pattern mode. Expect missing setup, controllers and arrangement."],
        ],
        note: "A scan cannot reconstruct bytes overwritten on the disk. If the directory copies disagree, keep the original image for further recovery.",
      },
      {
        title: "Make a repaired working copy",
        body: "For a track marked **Recovered**, select its badge or open its editor. Choose a separate editable copy or download the repaired song. This keeps readable MIDI channel events up to the first unsupported record and gives that track a new ending.",
        steps: [
          "Solo the affected track and listen past the point where you suspect the damage.",
          "Check sustain, missing releases and any notes hanging at the end. Compare the other parts with the original.",
          "Save under a fresh name. Keep both files if the damaged ending might contain something worth recovering later.",
        ],
      },
      {
        title: "Check before archiving",
        body: "Reopen the new file from the beginning, check its tempo and listen through the last bar. Compare other disks for matching setup data. Write down which parts came from a notes-only copy so another musician knows which decisions you reconstructed.",
      },
    ],
    related: ["atari-disk-images", "sysex-and-banks", "upload-son-files"],
  },
  {
    slug: "search-library",
    topic: "Files & recovery",
    art: "cloud",
    title: "Find a song by instrument, disk or date",
    description:
      "Search a personal or shared drive by filename and narrow a catalog by track, tempo, hardware or original modification date. Compare copies with the same name.",
    keywords:
      "drive library filter search look up date created original modified sort gear duplicates archive disks metadata instruments tags collection",
    action: library,
    parts: [
      {
        title: "Choose the right drive",
        body: "Open [My files](/files). Choose your drive or one under **Shared with me**. Search the file list there. Library search only sees files you can access in that drive. The site-wide search above is for public guides and features.",
      },
      {
        title: "Start broad, then narrow it down",
        body: "Type a filename fragment first. Search ignores case and tolerates differences in spacing and punctuation. Quotation marks keep a phrase together. Combine fields with a space and put a minus sign before an exclusion.",
        table: [
          ["Try this query", "Use it to find"],
          ["name:demo", "Files with DEMO in the name"],
          ["track:bass gear:hr16", "Catalogs listing both a bass track and an HR-16"],
          ["instrument:brass bpm:80-110", "Brass parts in a tempo range"],
          ["disk:2 -is:damaged", "Disk 2 without known damaged entries"],
          ["is:sysex", "Files with recorded System Exclusive data"],
          ["modified:1987", "Source dates in 1987"],
          ["modified:1987-04-22", "A particular day"],
        ],
        note: "Track, instrument and hardware filters need a catalog. A plain upload can have a name and modified time without that extra analysis. If the query is empty, remove filters or try the filename by itself.",
      },
      {
        title: "Decide which copy to open",
        body: "Switch to the list view to compare size and dates. Open **Details and actions** to check the source disk and any catalog notes. The additional information depends on what survived on the disk.",
        table: [
          ["Date", "Meaning"],
          ["Created", "Original creation time if it survived."],
          ["Modified", "Time saved on the source disk or supplied by the uploading device."],
          ["Date added", "When the library received this file."],
          ["History", "Revision times for the cloud copy."],
        ],
      },
      {
        title: "Keep both until you listen",
        body: "An Atari clock could be set incorrectly. Two files with identical names and sizes can still hold different arrangements. Play the opening, a transition and the ending, then download the versions worth keeping.",
      },
    ],
    related: ["upload-son-files", "share-a-drive", "revision-history"],
  },
];

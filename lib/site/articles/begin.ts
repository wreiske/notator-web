import { pickSong, studio, type Guide } from "../types";
import { source } from "../meta";

export const newSong: Guide = {
  slug: "new-song",
  topic: "First steps",
  art: "keys",
  title: "Write your first bar in a blank song",
  description:
    "Start a new .SON file, play a short melody with the computer keyboard and see the notes on the staff. No MIDI keyboard or account required.",
  keywords:
    "create new blank empty start compose write music from scratch begin QWERTY computer keyboard input notes first steps tutorial",
  action: studio,
  parts: [
    {
      title: "Start with an empty pattern",
      body: "Open the player and choose **New blank song**. From an open project, save your current work first, then choose **File → New Song (3.21)**. Work in Pattern mode with Arrange off. Choose the first track. For this exercise, use the built-in synth and a pitched instrument.",
      note: "On a phone or tablet, you can enter the same notes directly on the staff. Open the [score editor](/guides/edit-score) and choose a quarter note under **Insert Notes**.",
    },
    {
      title: "Give the part a name",
      body: "With the main screen active, press **Shift + Backspace**. Name the track **Melody** and confirm. Check that you are at the start of bar one and the meter is 4/4. With playback stopped, open **Step Input** or press **Shift + K**.",
    },
    {
      title: "Play four notes",
      body: "Choose **1/4** and set the gate to **Normal**. Release each key before pressing the next one. Take as much time as you need between the notes. The player places one note on each beat.",
      table: [
        ["Beat", "Computer key", "Pitch in Notator"],
        ["1", "A", "C3"],
        ["2", "D", "E3"],
        ["3", "G", "G3"],
        ["4", "D", "E3"],
      ],
      note: "Two keys held together form a chord. If the second note lands on the first, undo that step and release each key fully.",
    },
    {
      title: "Listen and save",
      body: "You should have four quarter notes filling one bar. Press **Esc** to leave Step Input.",
      steps: [
        "Rewind to bar one and press **Start**. Listen for the rise through C, E and G, then the return to E.",
        "Select the track. Look at the staff below it or tap **Score** to reveal it. Back in **Tracks**, choose **Piano roll** to inspect the notes.",
        "Choose **File → Save .SON File** for a local copy. To keep the song online, use **Save to My Files**.",
      ],
    },
  ],
  related: ["step-input", "edit-score", "arrange-patterns"],
};

export const transfer: Guide = {
  slug: "transfer-floppies",
  topic: "Files & recovery",
  art: "disk",
  title: "Transfer Notator songs from Atari ST floppies",
  description:
    "Use the desktop companion to make a raw .ST disk image and extract songs. Check one disk before working through a collection.",
  keywords:
    "USB floppy drive bulk archive physical transfer Notator Floppy Reader 720 KB FAT12 double density copy disk backup floppy_archive macOS Windows Linux",
  action: pickSong,
  parts: [
    {
      title: "Identify your starting point",
      body: "For physical disks, use a drive that can read the original format. The desktop reader and the web player have different jobs. If someone has already copied the music for you, start with what you have.",
      table: [
        ["Starting point", "Next step"],
        ["A physical floppy", "Read it on a computer with a compatible drive"],
        ["A .ST image", "[Browse the disk in the player](/guides/atari-disk-images)"],
        ["Folders of .SON files", "[Upload the songs you want](/guides/upload-son-files)"],
      ],
      note: "Keep the disks write-protected. Cancel any prompt to initialize or format them. A drive that handles one disk size may struggle with another.",
    },
    {
      title: "Read a single disk",
      body:
        "Get the [Notator Floppy Companion](" +
        source +
        "/tree/main/tools/notator-floppy) from the project. The reader uses Python 3 with Tk for the window. Direct device access may require additional permissions. Follow the companion’s setup instructions for your computer.",
      steps: [
        "Open the `tools/notator-floppy` folder in a terminal. Run `python3 notator_floppy.py detect` and check that the intended drive is present.",
        "Launch `python3 notator_floppy_gui.py`. Choose **Browse** and select an empty folder for this batch.",
        "Note the disk label, insert the disk and choose **Read Once**. Wait for the read, extraction and eject cycle to finish.",
      ],
    },
    {
      title: "Check the image and extracted files",
      body: "Look for a numbered image such as `disk_001.st` and a folder with the same number. Open the image in the player. Compare the filenames, listen to a song and check the end of the arrangement. Store the disk number with your notes so two files called SONG.SON stay distinguishable.",
    },
    {
      title: "Continue with the collection",
      body: "Choose **Start Bulk Mode** to repeat the process as you insert disks. Watch **History** and wait for the previous disk to finish. Choose **Stop Bulk Mode** when done. Keep a second copy of the images. Upload the extracted .SON files separately to your private library. The reader itself works locally.",
      note: "If one disk fails, set it aside and record its label and the message. For a readable image with missing files, try [Search for lost songs](/guides/recover-damaged-songs).",
    },
  ],
  related: ["atari-disk-images", "upload-son-files", "recover-damaged-songs"],
};

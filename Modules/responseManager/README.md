# Response Manager

Response Manager answers messages in a server by itself. Staff set up response groups; each group says which messages it
answers and how. A group can react with an emoji, reply, send a message in the channel, reply with one of the server's
stickers, or run one of the bot's commands.

## The command

`/response-manager` opens the panel. It needs the Manage Server permission and works only in a server. The panel lists
the groups, five on each page, with New to start a group and Edit to open one. The same panel is in the bot's
admin panel.

## What a group holds

A group has a name, an on or off switch and the channels it works in (up to five, or every channel when none is chosen).
A new group is created with Create, which stays off while the group has no name, holds a cooldown or a chance that
cannot be read, or has only answers that cannot be used; the line beside Create says which.

### Keywords and match modes

Keywords are typed one per line, or uploaded as a .txt file and downloaded the same way. A keyword may hold variables in
braces, such as `ts {hour}:{min}`, whose values Trigger Command can pass to the command's arguments; a reply or a
message does not replace them. The match mode decides how a keyword is found in a message:

| Match mode | The message matches when |
|---|---|
| Exact Match | it is the keyword |
| Contains | it holds the keyword anywhere |
| Starts With | it starts with the keyword |
| Word Boundary | it holds the keyword as a whole word |
| Any Message | always, also for a picture or a sticker; keywords are not used and system messages are skipped |

### Answers

| Response type | What the bot does |
|---|---|
| React with Emoji | reacts to the message with an emoji |
| Reply to Message | replies to the message |
| Send Response | sends a new message in the channel |
| Reply with Sticker | replies to the message with a sticker of this server |
| Trigger Command | runs one of the bot's commands, with its arguments taken from keyword variables or fixed values |

A group may hold several answers. Random picks one each time; Sequential goes through them in order. Replies and
messages may use variables such as `{userMention}` or `{channelMention}`; the Variables button lists them all.

A sticker is typed by its name or its id and looked up among the server's stickers when the pop-up is sent. An emoji is
typed as itself, as `:name:` or as a custom emoji the bot can use. A text that is no sticker or no emoji is kept as it
was typed, shown with the warning sign and its reason, and offered again by Edit; it is never sent. A long text kept
this way is stored whole, so changing the type back returns all of it; the list shows its first 100 characters. A new group whose
answers are all such texts cannot be created. Changing the response type reads every answer again for the new type:
into React as an emoji, into Reply with Sticker as a sticker, and into Reply to Message or Send Response as the text
that was typed. Answers stay as they are into Trigger Command and are read again for the new type out of it. The
response type is changed from the editor or from the list of answers, which then shows the new type's list from its
first page; Trigger Command opens the command's own panel. In the list of groups and in the editor, a React group shows
its first emoji that can be used in place of the smiley.

New Group always starts empty. A group left without Create is not kept: the next New Group replaces it.

Track History records each answer, so that a later reply to the bot's answer can use `{history:...}` variables.

### Limits

Limits is one panel with four parts, summed up in one line in the editor:

- Group cooldown: how many answers the group has (charges) and how long one takes to come back. No charges means no limit.
- Keyword cooldown: the same for each keyword on its own, used when the group has more than one keyword.
- Chance: the share of matching messages the group answers, typed as a percentage (`25%`, `0.1%`) or as one in N
  (`1 in 1000`, `1/1000`), from 1 in 1,000,000 up to 100%. Empty means every time. A message the group does not answer
  by chance costs no charge and leaves later groups free to answer it.
- Once per Member: each member is answered once in each channel. A turn that could not be answered is given back.

A cooldown or a chance that cannot be read is kept as typed with the warning sign, while the value before it stays in
force.

Groups are tried in the order of the list. The first group that answers ends the turn for that message; a group on
cooldown also stops the groups after it.

## Settings

| Setting | Default | What it sets |
|---|---|---|
| Maximum Groups | 50 | how many groups a server may have |
| Max Response Length | 10000 | the characters all answers of one group may take together |
| History Entries | 10 | how many answers Track History keeps per server |

## What it stores

Each server has its own files:

- `groups.json`: the groups and everything set in them.
- `history.json`: the latest answers recorded by Track History.
- `answered-<group>-<channel>.json`: the members a group with Once per Member answered in a channel. Deleting the group
  deletes these files.

Cooldowns are kept in memory and start full again when the bot restarts.

iCode connects the locally installed `icode` CLI to Paseo as an agent provider through ACP.

The plugin launches `icode acp` through Paseo's ACP adapter, exposes iCode's models, approval modes (`manual`, `auto`, `bypass`), reasoning, tool calls, usage updates, and session restore, and reports the installed CLI version in provider settings.

Setup requires `icode` to be installed and available on `PATH` on the daemon machine (or configured via provider command override in Paseo settings) and Paseo 0.22.0 or later.

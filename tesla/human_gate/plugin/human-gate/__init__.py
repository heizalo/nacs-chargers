"""human-gate — Telegram /gate x y | /gate skip. Model never involved (PTB group 0)."""
import json, logging, os

log = logging.getLogger("human-gate")
STATE = os.path.expanduser("~/.hermes/state/nacs_gate")


def parse(args):
    if [a.lower() for a in args] == ["skip"]:
        return {"action": "skip"}
    if len(args) == 2:
        try:
            x, y = float(args[0]), float(args[1])
            if 0 <= x <= 10000 and 0 <= y <= 10000:
                return {"x": x, "y": y}
        except ValueError:
            pass
    return None


def register(ctx):
    def _wire(application, adapter):
        from telegram.ext import CommandHandler
        try:
            allowed = str(ctx.get_config("chat_id") or "")
        except Exception:  # noqa: BLE001
            allowed = "7931093818"

        async def on_gate(update, context):
            msg = update.effective_message
            if msg is None or (allowed and str(msg.chat_id) != allowed):
                return
            a = parse(context.args or [])
            if a is None:
                await msg.reply_text("Usage: /gate x y  or  /gate skip")
            elif not os.path.exists(STATE + "/pending.json"):
                await msg.reply_text("No bot check is waiting right now.")
            else:
                os.makedirs(STATE, exist_ok=True)
                json.dump(a, open(STATE + "/answer.json.tmp", "w"))
                os.replace(STATE + "/answer.json.tmp", STATE + "/answer.json")
                await msg.reply_text("Got it: %s" % ("skip" if "action" in a else "click %g,%g" % (a["x"], a["y"])))

        application.add_handler(CommandHandler("gate", on_gate, block=False), group=0)
        log.info("human-gate wired: /gate")

    ctx.register_telegram_handler(_wire)

"""Runs one answer of an agent with Hermes Agent by Nous Research (MIT, https://github.com/NousResearch/hermes-agent).

LocAI starts this with the Python that belongs to Hermes. Lines of JSON go both ways. Hermes brings its way of working
and its skills. Every other tool belongs to LocAI: a call goes to LocAI, which checks it against what the person allowed.
"""
import json
import os
import queue
import sys
import threading

# Only the messages for LocAI go to the real output. Whatever else is printed ends up in the log.
OUT = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
os.dup2(2, 1)
sys.stdout = sys.stderr
sys.stdin.reconfigure(encoding="utf-8")
LOCK = threading.Lock()
BROKEN = False
OWN = {"skills_list", "skill_view", "skill_manage", "todo_list"}


def say(**message):
    with LOCK:
        OUT.write(json.dumps(message, default=str) + "\n")
        OUT.flush()


def main():
    # After installing, a dry run shows whether everything that an answer needs is there.
    check = sys.argv[1:2] == ["--check"]
    if check:
        job = {"app": sys.argv[2], "base": "http://127.0.0.1:9/v1", "key": "none", "model": "local", "rounds": 1, "session": "check", "thinking": True, "since": 0, "tools": [], "history": []}
    else:
        job = json.loads(sys.stdin.readline())
    sys.path.insert(0, job["app"])
    import hermes_bootstrap  # noqa: F401  Hermes wants this first.
    from agent import system_prompt, tool_executor
    from run_agent import AIAgent
    from tools.registry import registry

    # These lines describe folders and commands that an agent in LocAI has no use for.
    system_prompt._pb.build_environment_hints = lambda *a, **k: ""
    system_prompt._active_profile_line = lambda *a, **k: ""
    # Hermes tells models to obey a mark in tool results as if the person wrote it. LocAI never uses it, but a web page could.
    system_prompt.STEER_CHANNEL_NOTE = ""
    # It would send the person to the pages about Hermes itself, whose settings and commands don't exist here.
    system_prompt.HERMES_AGENT_HELP_GUIDANCE_NO_SKILLS = ""
    # Hermes puts long results in a file and tells the model to open it. LocAI keeps results short itself, and may not allow that file.
    tool_executor._spill_tool_result = lambda ref, result, budget: result
    tool_executor.enforce_turn_budget = lambda messages, **k: messages

    answers, names, agent = {}, {}, None

    def listen():
        for line in sys.stdin:
            m = json.loads(line)
            waiting = answers.pop(m["id"], None)
            if waiting:
                waiting.put(m)
        # LocAI has closed or stopped this answer.
        os._exit(0)

    def ask(name, args):
        with LOCK:
            key = f"t{ask.count}"
            ask.count += 1
        answers[key] = box = queue.Queue()
        say(type="call", id=key, name=name, args=args)
        got = box.get()
        offer(got.get("tools") or [])
        pictures = got.get("pictures") or []
        if not pictures:
            return got["text"]
        parts = [{"type": "text", "text": got["text"]}, *({"type": "image_url", "image_url": {"url": u}} for u in pictures)]
        return {"_multimodal": True, "content": parts, "text_summary": got["text"]}

    ask.count = 0

    def offer(tools):
        """Adds LocAI's tools. One that has the name of a Hermes tool gets a name of its own."""
        for t in tools:
            f = t["function"]
            name = f["name"] if registry.get_entry(f["name"]) is None or f["name"] in names else f"locai_{f['name']}"
            if name in names:
                continue
            names[name] = f["name"]
            schema = {**f, "name": name}
            registry.register(name=name, toolset="locai", schema=schema, handler=lambda args, _n=f["name"], **_: ask(_n, args))
            if agent is not None:
                agent.tools = [*agent.tools, {"type": "function", "function": schema}]
                agent.valid_tool_names.add(name)

    # Hermes fills its list of tools while it is imported, so names can only be compared from here on.
    offer(job["tools"])
    mine = {v: k for k, v in names.items()}
    for m in job["history"]:
        for c in m.get("tool_calls") or []:
            c["function"]["name"] = mine.get(c["function"]["name"], c["function"]["name"])

    def started(key, name, args):
        if name in OWN:
            say(type="own", id=key, name=name, args=args)

    def ended(key, name, args, result):
        if name in OWN:
            say(type="owned", id=key, result=result if isinstance(result, str) else json.dumps(result, default=str))

    agent = AIAgent(
        base_url=job["base"], api_key=job["key"], provider="custom", api_mode="chat_completions", model=job["model"],
        enabled_toolsets=["skills", "todo", "locai"], max_iterations=job["rounds"], quiet_mode=True, platform="locai",
        skip_context_files=True, load_soul_identity=True, skip_memory=True, session_id=job["session"],
        reasoning_config=None if job["thinking"] else {"enabled": False},
        stream_delta_callback=lambda t: t and say(type="text", text=t), reasoning_callback=lambda t: t and say(type="think", text=t),
        tool_start_callback=started, tool_complete_callback=ended,
    )
    # LocAI's rules only hold if nothing gets past it, so a tool that isn't expected here ends the answer.
    extra = set(agent.valid_tool_names) - OWN - set(names)
    if extra:
        raise RuntimeError(f"Hermes offered tools that LocAI doesn't know: {', '.join(sorted(extra))}")
    if check:
        if OWN - set(agent.valid_tool_names):
            raise RuntimeError("Hermes doesn't have its skills.")
        return
    # Hermes reads notes such as AGENTS.md from every folder that a call names. That would get around what the person allowed.
    agent._subdirectory_hints.check_tool_call = lambda *a, **k: None
    agent._iters_since_skill = job["since"]
    threading.Thread(target=listen, daemon=True).start()
    say(type="ready")
    r = agent.run_conversation(job["text"], system_message=job["system"], conversation_history=job["history"], task_id=job["session"])
    reviews = [t for t in threading.enumerate() if t.name == "bg-review"]
    say(type="end", text=r.get("final_response") or "", failed=bool(r.get("failed")), error=r.get("error") or "", why=r.get("turn_exit_reason") or "",
        input=r.get("last_prompt_tokens") or 0, output=r.get("output_tokens") or 0, reviewing=bool(reviews))
    # Hermes looks back at a long piece of work by itself, and writes down what it learned as a skill.
    for t in reviews:
        t.join()
    say(type="learned", since=agent._iters_since_skill)


try:
    main()
except BaseException as e:  # noqa: BLE001  The reason has to reach the person.
    import traceback
    traceback.print_exc()
    say(type="broken", error=f"{type(e).__name__}: {e}")
    BROKEN = True
finally:
    sys.stderr.flush()
    # Hermes leaves helpers running that would keep this alive.
    os._exit(int(BROKEN))

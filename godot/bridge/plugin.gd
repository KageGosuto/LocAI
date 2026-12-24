@tool
extends EditorPlugin
## The part of LocAI that runs inside the Godot editor. LocAI starts Godot with an address and a one-time key. Without them
## this does nothing. Every request comes from LocAI, which has already checked what the model may do.

const MOST_WIDE := 1280
const AWAY := Vector2i(-24000, -24000)

var line: StreamPeerTCP
var inbox := PackedByteArray()
var key := ""
var greeted := false
var ready_at := 0
var watched := false
var pictured := 0
var stale := true
var showing := false
## The person uses Godot on its page in LocAI. LocAI puts the window there.
var inside := false
var viewed := false
var busy := false
var waiting: Array = []
var heard: Heard


class Heard extends Logger:
	var list: Array = []
	var on := false
	var lock := Mutex.new()

	func _log_error(_function: String, file: String, at: int, code: String, rationale: String, _notify: bool, _type: int, _traces: Array) -> void:
		if not on: return
		lock.lock()
		if list.size() < 40: list.append({"text": rationale if rationale else code, "file": file, "line": at})
		lock.unlock()

	func _log_message(_message: String, _error: bool) -> void:
		pass

	func start() -> void:
		lock.lock(); list = []; on = true; lock.unlock()

	func stop() -> Array:
		lock.lock(); on = false; var l := list; lock.unlock()
		return l


## Reloading the project, or going to the list of projects, would start one more Godot that LocAI knows nothing about. Godot
## decides that after this add-on has ended, so this waits for the very end. LocAI opens the project again itself.
class Last extends Node:
	var line: StreamPeerTCP

	func _exit_tree() -> void:
		if OS.is_restart_on_exit_set():
			var again := not OS.get_restart_on_exit_arguments().has("--project-manager")
			OS.set_restart_on_exit(false)
			if again and line.get_status() == StreamPeerTCP.STATUS_CONNECTED:
				var body := JSON.stringify({"again": true}).to_utf8_buffer()
				var head := PackedByteArray([0, 0, 0, 0, 0])
				head.encode_u32(0, body.size() + 1)
				line.put_data(head + body)
		line.disconnect_from_host()


func _enter_tree() -> void:
	var address := OS.get_environment("LOCAI_GODOT_PORT")
	key = OS.get_environment("LOCAI_GODOT_KEY")
	# A game that is started from this editor must not find the key.
	OS.unset_environment("LOCAI_GODOT_KEY")
	OS.unset_environment("LOCAI_GODOT_PORT")
	set_process(false)
	if key.is_empty() or not address.is_valid_int(): return
	heard = Heard.new()
	OS.add_logger(heard)
	line = StreamPeerTCP.new()
	line.connect_to_host("127.0.0.1", address.to_int())
	var last := Last.new()
	last.line = line
	get_tree().root.add_child.call_deferred(last, false, Node.INTERNAL_MODE_BACK)
	RenderingServer.frame_post_draw.connect(_drawn)
	set_process(true)


func _exit_tree() -> void:
	if heard: OS.remove_logger(heard)
	if RenderingServer.frame_post_draw.is_connected(_drawn): RenderingServer.frame_post_draw.disconnect(_drawn)


func _notification(what: int) -> void:
	# Someone brought the window up from the taskbar, so it is theirs now.
	if what == NOTIFICATION_APPLICATION_FOCUS_IN and greeted and not showing and Time.get_ticks_msec() - ready_at > 3000: say({"touched": true})


func _process(_delta: float) -> void:
	line.poll()
	var s := line.get_status()
	if s == StreamPeerTCP.STATUS_CONNECTING: return
	if s != StreamPeerTCP.STATUS_CONNECTED:
		# LocAI is gone. The window must not stay out of reach with somebody's work in it.
		set_process(false)
		if not showing: EditorInterface.save_all_scenes(); get_tree().quit()
		return
	if not greeted:
		if EditorInterface.get_resource_filesystem().is_scanning(): return
		greeted = true
		ready_at = Time.get_ticks_msec()
		line.set_no_delay(true)
		# While LocAI shows the pictures, nothing here may lie outside the one window.
		var hello := {"key": key, "version": Engine.get_version_info().string}
		# As text, because it can be larger than what JSON keeps exactly.
		if DisplayServer.get_name() == "Windows": hello.window = str(DisplayServer.window_get_native_handle(DisplayServer.WINDOW_HANDLE))
		say(hello)
	var n := line.get_available_bytes()
	if n > 0: inbox.append_array(line.get_data(n)[1])
	while inbox.size() >= 4:
		var size := inbox.decode_u32(0)
		if inbox.size() < 4 + size: break
		var request: Variant = JSON.parse_string(inbox.slice(4, 4 + size).get_string_from_utf8())
		inbox = inbox.slice(4 + size)
		if request is Dictionary: waiting.append(request)
	if not busy and not waiting.is_empty(): _next()
	if watched and stale and Time.get_ticks_msec() - pictured > 180: _picture()


func _next() -> void:
	busy = true
	var r: Dictionary = waiting.pop_front()
	var answer: Variant = await _do(r)
	if r.has("id"): say({"id": r.id, "result": answer if answer != null else _bad("This step stopped inside Godot.")})
	busy = false


func say(what: Dictionary) -> void:
	_send(0, JSON.stringify(what).to_utf8_buffer())


func _send(kind: int, body: PackedByteArray) -> void:
	var head := PackedByteArray()
	head.resize(5)
	head.encode_u32(0, body.size() + 1)
	head[4] = kind
	head.append_array(body)
	line.put_data(head)


func _drawn() -> void:
	stale = true


func _picture() -> void:
	if DisplayServer.get_name() == "headless": watched = false; return
	stale = false
	pictured = Time.get_ticks_msec()
	var image := get_tree().root.get_texture().get_image()
	if image == null or image.is_empty(): return
	if image.get_width() > MOST_WIDE: image.resize(MOST_WIDE, roundi(float(image.get_height()) * MOST_WIDE / image.get_width()), Image.INTERPOLATE_BILINEAR)
	image.convert(Image.FORMAT_RGB8)
	_send(1, image.save_jpg_to_buffer(0.8))


func _bad(text: String) -> Dictionary:
	return {"error": text}


func _do(r: Dictionary) -> Variant:
	match str(r.get("do", "")):
		"watch":
			watched = r.on
			stale = true
			if watched: EditorInterface.get_base_control().queue_redraw()
			return {}
		"show": return await _show(r.on, r.get("inside", false))
		"about": return _about()
		"tree": return await _tree(r)
		"scene": return await _new_scene(r)
		"add": return await _add(r)
		"change": return await _change(r)
		"remove": return await _remove(r)
		"check": return await _check(r)
		"setup": return _setup(r)
		"class": return _class(r)
		"scan": return await _scan(r)
		"code": return await _code(r)
		"save": EditorInterface.save_all_scenes(); return {}
		"quit":
			EditorInterface.save_all_scenes()
			get_tree().quit.call_deferred()
			return {}
	return _bad("LocAI asked for something this version doesn't know.")


## Godot's own play button would open one more window. On the page, LocAI plays the game itself.
func _build() -> bool:
	if not inside: return true
	print("LocAI plays the game in the Play tab beside the editor. The message about a build callback only means that Godot didn't open a window for it.")
	say({"play": true})
	return false


## Keeps the whole editor visible in a small space.
func _fit() -> void:
	var w := get_tree().root
	var room := Vector2(w.size) / (Vector2(1150, 640) * EditorInterface.get_editor_scale())
	w.content_scale_factor = clampf(minf(room.x, room.y), 0.6, 1.0) if inside else 1.0


func _show(on: bool, there: bool) -> Dictionary:
	showing = on
	if DisplayServer.get_name() == "headless": return {}
	var w := get_tree().root
	var was := inside
	inside = on and there
	if not w.size_changed.is_connected(_fit): w.size_changed.connect(_fit)
	if inside:
		if w.mode != Window.MODE_WINDOWED: w.mode = Window.MODE_WINDOWED
		w.borderless = true
		w.min_size = Vector2i.ZERO
		_fit()
		# Godot starts in the 3D view, whatever the scene is.
		var root := EditorInterface.get_edited_scene_root()
		if root and not viewed: viewed = true; EditorInterface.set_main_screen_editor("3D" if root is Node3D else "2D")
	elif was:
		if w.mode != Window.MODE_WINDOWED: w.mode = Window.MODE_WINDOWED
		w.position = AWAY
		w.size = Vector2i(1500, 900)
		_fit()
	elif on:
		w.borderless = false
		w.mode = Window.MODE_WINDOWED
		var room := DisplayServer.screen_get_usable_rect(DisplayServer.get_primary_screen())
		w.size = Vector2i(Vector2(room.size) * 0.9)
		w.position = room.position + (room.size - w.size) / 2
		w.mode = Window.MODE_MAXIMIZED
		w.always_on_top = true
		w.grab_focus()
		await get_tree().create_timer(0.2).timeout
		w.always_on_top = false
	else:
		w.mode = Window.MODE_WINDOWED
		w.position = AWAY
	return {}


func _about() -> Dictionary:
	var files: Array = []
	_files(EditorInterface.get_resource_filesystem().get_filesystem(), files)
	var actions := {}
	for p in ProjectSettings.get_property_list():
		if p.name.begins_with("input/") and not p.name.begins_with("input/ui_") and not p.name.begins_with("input/spatial_editor"):
			var a: Variant = ProjectSettings.get_setting(p.name)
			if a is Dictionary: actions[p.name.trim_prefix("input/")] = a.get("events", []).map(func(e): return e.as_text())
	var root := EditorInterface.get_edited_scene_root()
	return {
		"files": files, "actions": actions, "scene": root.scene_file_path if root else "",
		"main": ProjectSettings.get_setting("application/run/main_scene", ""), "title": ProjectSettings.get_setting("application/config/name", ""),
		"width": ProjectSettings.get_setting("display/window/size/viewport_width"), "height": ProjectSettings.get_setting("display/window/size/viewport_height"),
	}


func _files(d: EditorFileSystemDirectory, out: Array) -> void:
	if d == null or d.get_path().begins_with("res://addons/"): return
	for i in d.get_file_count():
		if out.size() < 300: out.append({"path": d.get_file_path(i), "type": str(d.get_file_type(i))})
	for i in d.get_subdir_count(): _files(d.get_subdir(i), out)


## Brings a scene up in the editor, so that whoever watches sees what is worked on. Returns what went wrong, or nothing.
func _open(path: String) -> String:
	var root := EditorInterface.get_edited_scene_root()
	if path.is_empty(): return "" if root else "No scene is open. Say which scene, such as res://main.tscn."
	if root and root.scene_file_path == path: return ""
	if not ResourceLoader.exists(path, "PackedScene"): return "There is no scene called %s." % path
	EditorInterface.open_scene_from_path(path)
	for i in 100:
		await get_tree().process_frame
		root = EditorInterface.get_edited_scene_root()
		if root and root.scene_file_path == path:
			EditorInterface.set_main_screen_editor("3D" if root is Node3D else "2D")
			return ""
	return "Godot couldn't open %s. Something it uses may be missing or broken." % path


func _find(path: String) -> Node:
	var root := EditorInterface.get_edited_scene_root()
	var p := path.strip_edges().trim_prefix("/").trim_prefix("./")
	if p in ["", ".", "root", str(root.name)]: return root
	var n := root.get_node_or_null(p)
	if n == null and p.begins_with(str(root.name) + "/"): n = root.get_node_or_null(p.substr(str(root.name).length() + 1))
	# Small models often give only the name.
	if n == null and not p.contains("/"): n = root.find_child(p, true, true)
	return n if n and (n == root or root.is_ancestor_of(n)) else null


func _where(n: Node) -> String:
	var root := EditorInterface.get_edited_scene_root()
	return "." if n == root else str(root.get_path_to(n))


func _missing(path: String) -> Dictionary:
	var names: Array = []
	_walk(EditorInterface.get_edited_scene_root(), func(n): names.append(_where(n)))
	return _bad("There is no node called \"%s\" in this scene. It has: %s." % [path, ", ".join(names.slice(0, 60))])


func _walk(n: Node, f: Callable) -> void:
	f.call(n)
	if n != EditorInterface.get_edited_scene_root() and n.scene_file_path: return
	for c in n.get_children(): _walk(c, f)


func _tree(r: Dictionary) -> Dictionary:
	var wrong := await _open(str(r.get("scene", "")))
	if wrong: return _bad(wrong)
	var list: Array = []
	_walk(EditorInterface.get_edited_scene_root(), func(n: Node):
		if list.size() >= 200: return
		var item := {"node": _where(n), "type": n.get_class(), "set": _changed(n)}
		var s: Variant = n.get_script()
		if s: item.script = s.resource_path
		if n.scene_file_path and list.size(): item.scene = n.scene_file_path
		list.append(item))
	return {"scene": EditorInterface.get_edited_scene_root().scene_file_path, "nodes": list}


## The properties that differ from what a new object of this kind has.
func _changed(o: Object) -> Dictionary:
	var out := {}
	if o is Node3D:
		# The three parts say more than the matrix that Godot stores.
		if o.position != Vector3.ZERO: out.position = _plain(o.position)
		if o.rotation != Vector3.ZERO: out.rotation_degrees = _plain(o.rotation_degrees)
		if o.scale != Vector3.ONE: out.scale = _plain(o.scale)
	for p in o.get_property_list():
		if not (p.usage & PROPERTY_USAGE_STORAGE) or p.name in ["transform", "script", "owner", "unique_name_in_owner", "resource_path", "resource_local_to_scene", "resource_name"] or p.name.begins_with("metadata/"): continue
		var v: Variant = o.get(p.name)
		var usual: Variant = ClassDB.class_get_property_default_value(o.get_class(), p.name)
		if v == null or (typeof(v) == typeof(usual) and v == usual): continue
		if out.size() >= 20: break
		out[p.name] = _plain(v)
	return out


func _plain(v: Variant) -> Variant:
	match typeof(v):
		TYPE_BOOL, TYPE_INT, TYPE_FLOAT: return v
		TYPE_COLOR: return "#" + v.to_html()
		# As the lists that a model writes itself.
		TYPE_VECTOR2, TYPE_VECTOR2I: return [_round(v.x), _round(v.y)]
		TYPE_VECTOR3, TYPE_VECTOR3I: return [_round(v.x), _round(v.y), _round(v.z)]
		TYPE_OBJECT:
			if not is_instance_valid(v): return null
			if v is Resource and v.resource_path and not v.resource_path.contains("::"): return v.resource_path
			return "%s %s" % [v.get_class(), JSON.stringify(_changed(v))] if v is Resource else v.get_class()
	return str(v).left(200)


func _round(x: float) -> Variant:
	return int(x) if x == floorf(x) and absf(x) < 1e9 else snappedf(x, 0.001)


func _new_scene(r: Dictionary) -> Dictionary:
	var made: Variant = _node(str(r.type), str(r.name))
	if made is Dictionary: return made
	var p := PackedScene.new()
	p.pack(made)
	made.free()
	DirAccess.make_dir_recursive_absolute(str(r.path).get_base_dir())
	var e := ResourceSaver.save(p, r.path)
	if e != OK: return _bad("The scene couldn't be saved: %s." % error_string(e))
	EditorInterface.get_resource_filesystem().update_file(r.path)
	var wrong := await _open(r.path)
	return _bad(wrong) if wrong else {"scene": r.path}


func _node(type: String, named: String) -> Variant:
	if type.ends_with(".tscn") or type.ends_with(".glb") or type.ends_with(".gltf"):
		if not ResourceLoader.exists(type, "PackedScene"): return _bad("There is no scene or model called %s in this project." % type)
		var inside: Node = (load(type) as PackedScene).instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
		if named: inside.name = named
		return inside
	if not ClassDB.class_exists(type) or not ClassDB.is_parent_class(type, "Node") or type.begins_with("Editor") or not ClassDB.can_instantiate(type):
		var near := _near(type, Array(ClassDB.get_inheriters_from_class("Node")))
		return _bad("Godot has no node type \"%s\".%s" % [type, " Did you mean %s?" % ", ".join(near) if near else ""])
	var n: Node = ClassDB.instantiate(type)
	n.name = named if named else type
	return n


func _near(word: String, all: Array) -> Array:
	var rated := all.map(func(x): return [str(x).to_lower().similarity(word.to_lower()), str(x)]).filter(func(x): return x[0] > 0.4)
	rated.sort_custom(func(a, b): return a[0] > b[0])
	return rated.slice(0, 5).map(func(x): return x[1])


func _add(r: Dictionary) -> Dictionary:
	var wrong := await _open(str(r.get("scene", "")))
	if wrong: return _bad(wrong)
	var parent := _find(str(r.get("parent", "")))
	if parent == null: return _missing(str(r.parent))
	if str(r.type) == EditorInterface.get_edited_scene_root().scene_file_path: return _bad("A scene can't contain itself.")
	var made: Variant = _node(str(r.type), str(r.get("name", "")))
	if made is Dictionary: return made
	var n: Node = made
	var ready_values := _values(n, r.get("properties", {}))
	if ready_values.has("error"): n.free(); return ready_values
	for k in ready_values.set: n.set(k, ready_values.set[k])
	var root := EditorInterface.get_edited_scene_root()
	var undo := get_undo_redo()
	undo.create_action("LocAI: add %s" % n.name, UndoRedo.MERGE_DISABLE, root)
	undo.add_do_method(parent, "add_child", n, true)
	undo.add_do_property(n, "owner", root)
	undo.add_do_reference(n)
	undo.add_undo_method(parent, "remove_child", n)
	undo.commit_action()
	return _done(n)


func _done(n: Node) -> Dictionary:
	EditorInterface.get_selection().clear()
	EditorInterface.get_selection().add_node(n)
	EditorInterface.edit_node(n)
	var out := {"node": _where(n), "type": n.get_class(), "set": _changed(n)}
	if n.scene_file_path and n != EditorInterface.get_edited_scene_root(): out.scene = n.scene_file_path
	if n is Control: out.set.size = _plain(n.size)
	var e := EditorInterface.save_scene()
	if e != OK: out.note = "The scene couldn't be saved: %s." % error_string(e)
	elif (n is CollisionShape2D or n is CollisionShape3D) and n.shape == null: out.note = "It has no shape yet, so nothing can touch it. Set \"shape\"."
	elif (n is MeshInstance2D or n is MeshInstance3D) and n.mesh == null: out.note = "It has no mesh yet, so it can't be seen. Set \"mesh\"."
	elif (n is Sprite2D or n is Sprite3D) and n.texture == null: out.note = "It has no texture yet, so it can't be seen. Set \"texture\"."
	return out


func _change(r: Dictionary) -> Dictionary:
	var wrong := await _open(str(r.get("scene", "")))
	if wrong: return _bad(wrong)
	var n := _find(str(r.node))
	if n == null: return _missing(str(r.node))
	var root := EditorInterface.get_edited_scene_root()
	var v := _values(n, r.get("properties", {}))
	if v.has("error"): return v
	var home: Node = null
	if r.get("parent"):
		home = _find(str(r.parent))
		if home == null: return _missing(str(r.parent))
		if n == root or home == n or n.is_ancestor_of(home): return _bad("A node can't be moved into itself, and the top node can't be moved.")
	var undo := get_undo_redo()
	undo.create_action("LocAI: change %s" % n.name, UndoRedo.MERGE_DISABLE, root)
	for k in v.set:
		undo.add_do_property(n, k, v.set[k])
		undo.add_undo_property(n, k, n.get(k))
	if r.get("name"):
		undo.add_do_property(n, "name", str(r.name))
		undo.add_undo_property(n, "name", n.name)
	if home and home != n.get_parent():
		undo.add_do_method(n, "reparent", home)
		undo.add_undo_method(n, "reparent", n.get_parent())
	undo.commit_action()
	if home: _own(n, root)
	return _done(n)


func _own(n: Node, root: Node) -> void:
	if n != root: n.owner = root
	if n.scene_file_path and n != root: return
	for c in n.get_children(): _own(c, root)


func _remove(r: Dictionary) -> Dictionary:
	var wrong := await _open(str(r.get("scene", "")))
	if wrong: return _bad(wrong)
	var n := _find(str(r.node))
	if n == null: return _missing(str(r.node))
	var root := EditorInterface.get_edited_scene_root()
	if n == root: return _bad("The top node can't be removed. Make a new scene instead.")
	var name_was := _where(n)
	var undo := get_undo_redo()
	undo.create_action("LocAI: remove %s" % n.name, UndoRedo.MERGE_DISABLE, root)
	undo.add_do_method(n.get_parent(), "remove_child", n)
	undo.add_undo_method(n.get_parent(), "add_child", n, true)
	undo.add_undo_property(n, "owner", root)
	undo.add_undo_reference(n)
	undo.commit_action()
	EditorInterface.save_scene()
	return {"removed": name_was}


# Values. Everything is built here from plain numbers and words. Godot's own text format can hold scripts, so it is never used.

func _values(o: Object, given: Variant) -> Dictionary:
	var out := {}
	if given == null: return {"set": out}
	if not given is Dictionary: return _bad("Give the properties as names with values.")
	var known := {}
	for p in o.get_property_list(): known[p.name] = p
	for k in given:
		var named := str(k).replace(".", ":")
		var part := ""
		if named.contains(":"): part = named.get_slice(":", 1); named = named.get_slice(":", 0)
		if named == "rotation" and o is Node3D and given[k] is Array and given[k].any(func(x): return absf(float(x)) > TAU): named = "rotation_degrees"
		if not known.has(named) or named in ["owner", "resource_path", "multiplayer"] or named.contains("expression"):
			var near := _near(named, known.keys().filter(func(x): return known[x].usage & PROPERTY_USAGE_EDITOR))
			return _bad("%s has no property \"%s\".%s" % [o.get_class(), named, " Did you mean %s?" % ", ".join(near) if near else ""])
		var v: Variant
		if part:
			v = out.get(named, o.get(named))
			if not part in ["x", "y", "z", "w", "r", "g", "b", "a"] or not typeof(v) in [TYPE_VECTOR2, TYPE_VECTOR2I, TYPE_VECTOR3, TYPE_VECTOR3I, TYPE_COLOR]: return _bad("\"%s\" can't be set in parts. Give the whole %s." % [k, named])
			v[part] = float(given[k])
		else:
			v = _value(given[k], known[named])
			if v is Dictionary and v.has("__error"): return _bad("%s: %s" % [named, v.__error])
		out[named] = v
	return {"set": out}


func _no(text: String) -> Dictionary:
	return {"__error": text}


func _numbers(v: Variant, n: int) -> Variant:
	var list: Array = []
	if v is Array: list = v
	elif v is Dictionary:
		for k in ["x", "y", "z", "w"]: if v.has(k): list.append(v[k])
	elif v is String:
		var found := RegEx.create_from_string("-?\\d+(\\.\\d+)?(e-?\\d+)?").search_all(v.get_slice("(", 1) if v.contains("(") else v)
		list = found.map(func(m): return m.get_string())
	elif v is float or v is int: for i in n: list.append(v)
	if list.size() != n: return _no("needs %d numbers, such as [%s]." % [n, ", ".join(range(n).map(func(i): return str(i)))])
	return list.map(func(x): return float(x))


func _value(v: Variant, p: Dictionary) -> Variant:
	var n: Variant
	match p.type:
		TYPE_BOOL: return v if v is bool else str(v).to_lower() in ["true", "1", "yes"]
		TYPE_INT, TYPE_FLOAT:
			if v is String and p.type == TYPE_INT and p.hint in [PROPERTY_HINT_ENUM, PROPERTY_HINT_FLAGS]:
				var at := 0
				for choice in p.hint_string.split(","):
					var bits: PackedStringArray = choice.split(":")
					if bits.size() > 1: at = bits[1].to_int()
					if bits[0].to_lower().replace(" ", "_") == v.to_lower().replace(" ", "_"): return at
					at += 1
				if not v.is_valid_int(): return _no("has these choices: %s." % p.hint_string)
			if v is String and not v.is_valid_float(): return _no("needs a number.")
			if not (v is String or v is float or v is int or v is bool): return _no("needs a number.")
			return int(v) if p.type == TYPE_INT else float(v)
		TYPE_STRING: return str(v)
		TYPE_STRING_NAME: return StringName(str(v))
		TYPE_NODE_PATH: return NodePath(str(v))
		TYPE_VECTOR2, TYPE_VECTOR2I:
			n = _numbers(v, 2)
			if n is Dictionary: return n
			return Vector2(n[0], n[1]) if p.type == TYPE_VECTOR2 else Vector2i(int(n[0]), int(n[1]))
		TYPE_VECTOR3, TYPE_VECTOR3I:
			n = _numbers(v, 3)
			if n is Dictionary: return n
			return Vector3(n[0], n[1], n[2]) if p.type == TYPE_VECTOR3 else Vector3i(int(n[0]), int(n[1]), int(n[2]))
		TYPE_VECTOR4, TYPE_QUATERNION, TYPE_RECT2:
			n = _numbers(v, 4)
			if n is Dictionary: return n
			return Rect2(n[0], n[1], n[2], n[3]) if p.type == TYPE_RECT2 else Vector4(n[0], n[1], n[2], n[3]) if p.type == TYPE_VECTOR4 else Quaternion(n[0], n[1], n[2], n[3]).normalized()
		TYPE_COLOR:
			if v is Array and v.size() in [3, 4]:
				var big: bool = v.any(func(x): return float(x) > 1.0)
				var c := Color(float(v[0]), float(v[1]), float(v[2]))
				if big: c = Color(c.r / 255.0, c.g / 255.0, c.b / 255.0)
				if v.size() == 4: c.a = float(v[3]) if float(v[3]) <= 1.0 else float(v[3]) / 255.0
				return c
			if v is String and v.contains("("): return _value(Array(_numbers(v, 4) if v.count(",") == 3 else _numbers(v, 3)), p)
			if v is String and (Color.html_is_valid(v) or Color.from_string(v, Color(0, 0, 0, 0)).a > 0): return Color.from_string(v, Color.WHITE)
			return _no("needs a color such as \"#ffaa33\".")
		TYPE_PACKED_VECTOR2_ARRAY, TYPE_PACKED_VECTOR3_ARRAY:
			if not v is Array: return _no("needs a list of points.")
			var wide := 2 if p.type == TYPE_PACKED_VECTOR2_ARRAY else 3
			var out: Array = []
			for x in v:
				n = _numbers(x, wide)
				if n is Dictionary: return n
				out.append(Vector2(n[0], n[1]) if wide == 2 else Vector3(n[0], n[1], n[2]))
			return PackedVector2Array(out) if wide == 2 else PackedVector3Array(out)
		TYPE_PACKED_STRING_ARRAY: return PackedStringArray(v.map(func(x): return str(x))) if v is Array else _no("needs a list of words.")
		TYPE_PACKED_FLOAT32_ARRAY: return PackedFloat32Array(v) if v is Array else _no("needs a list of numbers.")
		TYPE_PACKED_COLOR_ARRAY: return PackedColorArray(v.map(func(x): return Color.from_string(str(x), Color.WHITE))) if v is Array else _no("needs a list of colors.")
		TYPE_OBJECT: return _resource(v, p)
	return _no("can't be set this way. Set it in the _ready function of a script.")


func _resource(v: Variant, p: Dictionary) -> Variant:
	if v == null or (v is String and v.to_lower() in ["", "null", "none"]): return null
	var wants: PackedStringArray = str(p.hint_string).split(",")
	if v is String and v.begins_with("res://"):
		if v.contains("..") or v.begins_with("res://addons/") or not ResourceLoader.exists(v): return _no("there is no file %s." % v)
		var got: Resource = load(v)
		if got == null: return _no("%s couldn't be opened." % v)
		if p.name != "script" and wants[0] and not Array(wants).any(func(w): return got.is_class(w)): return _no("needs a %s, and %s is a %s." % [p.hint_string, v, got.get_class()])
		return got
	if p.name == "script": return _no("give the path of a script, such as res://player.gd.")
	if v is String: v = {"type": v}
	if not v is Dictionary: return _no("give a file such as res://icon.png, or a new one such as {\"type\": \"%s\"}." % wants[0])
	var given: Dictionary = v.duplicate()
	var type := str(given.get("type", wants[0] if wants.size() == 1 else ""))
	given.erase("type")
	if not ClassDB.class_exists(type) or not ClassDB.is_parent_class(type, "Resource") or not ClassDB.can_instantiate(type) or ClassDB.is_parent_class(type, "Script") or type.begins_with("Editor") or type.contains("Expression") or type == "GDExtension":
		var near: Array = []
		for w in wants: near.append_array(Array(ClassDB.get_inheriters_from_class(w)) if ClassDB.class_exists(w) else [])
		return _no("Godot has no \"%s\".%s" % [type, " It takes: %s." % ", ".join(near.slice(0, 20)) if near else ""])
	if wants[0] and not Array(wants).any(func(w): return ClassDB.is_parent_class(type, w)): return _no("needs a %s, not a %s." % [p.hint_string, type])
	var made: Resource = ClassDB.instantiate(type)
	var inner := _values(made, given)
	if inner.has("error"): return _no(inner.error)
	for k in inner.set: made.set(k, inner.set[k])
	return made


# Files, settings and help.

func _scan(r: Dictionary) -> Dictionary:
	var fs := EditorInterface.get_resource_filesystem()
	heard.start()
	fs.scan()
	await get_tree().process_frame
	for i in 1200:
		if not fs.is_scanning(): break
		await get_tree().process_frame
	await get_tree().process_frame
	return {"found": r.get("paths", []).filter(func(p): return ResourceLoader.exists(p)), "errors": heard.stop()}


## Compiles a script or shader without running it, and shows it in the script editor.
func _check(r: Dictionary) -> Dictionary:
	var path := str(r.path)
	EditorInterface.get_resource_filesystem().update_file(path)
	if not path.ends_with(".gd") and not path.ends_with(".gdshader"): return {"errors": []}
	heard.start()
	var s: Variant = ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_REPLACE)
	if s is GDScript:
		s.source_code = FileAccess.get_file_as_string(path)
		s.reload(true)
	await get_tree().process_frame
	var errors := heard.stop().filter(func(e): return e.file == path or e.text.contains("Parse Error") or e.text.contains("Compile Error"))
	if s is GDScript and not r.get("quiet", false):
		EditorInterface.edit_script(s)
		# An open script keeps its old text, and Godot would write that back over the new one.
		var scripts := EditorInterface.get_script_editor()
		var at := scripts.get_open_scripts().find(s)
		var page: Control = scripts.get_open_script_editors()[at].get_base_editor() if at >= 0 else null
		if page is CodeEdit and page.text != s.source_code:
			page.text = s.source_code
			page.tag_saved_version()
		EditorInterface.set_main_screen_editor("Script")
	return {"errors": errors}


func _setup(r: Dictionary) -> Dictionary:
	var out := {}
	if r.get("title"): ProjectSettings.set_setting("application/config/name", str(r.title))
	if r.get("main_scene"):
		if not ResourceLoader.exists(str(r.main_scene), "PackedScene"): return _bad("There is no scene called %s." % r.main_scene)
		ProjectSettings.set_setting("application/run/main_scene", str(r.main_scene))
	if r.get("width"): ProjectSettings.set_setting("display/window/size/viewport_width", clampi(int(r.width), 64, 7680))
	if r.get("height"): ProjectSettings.set_setting("display/window/size/viewport_height", clampi(int(r.height), 64, 4320))
	var keys: Variant = r.get("keys")
	if keys is Dictionary:
		for action in keys:
			var events: Array = []
			for k in (keys[action] if keys[action] is Array else str(keys[action]).split(",")):
				var named := str(k).strip_edges()
				var mouse: int = {"left mouse": MOUSE_BUTTON_LEFT, "right mouse": MOUSE_BUTTON_RIGHT, "middle mouse": MOUSE_BUTTON_MIDDLE}.get(named.to_lower().replace(" button", ""), 0)
				if mouse:
					var m := InputEventMouseButton.new()
					m.button_index = mouse as MouseButton
					events.append(m)
					continue
				var code := OS.find_keycode_from_string({"arrowleft": "Left", "arrowright": "Right", "arrowup": "Up", "arrowdown": "Down", "left arrow": "Left", "right arrow": "Right", "up arrow": "Up", "down arrow": "Down", "spacebar": "Space", "esc": "Escape", "return": "Enter"}.get(named.to_lower(), named.trim_prefix("KEY_").capitalize() if named.length() > 1 else named.to_upper()))
				if code == KEY_NONE: return _bad("There is no key called \"%s\". Use names such as Space, Left, A or Left mouse." % named)
				var e := InputEventKey.new()
				e.physical_keycode = code
				events.append(e)
			ProjectSettings.set_setting("input/" + str(action), {"deadzone": 0.2, "events": events})
	var e := ProjectSettings.save()
	return _bad("The settings couldn't be saved: %s." % error_string(e)) if e != OK else out


func _class(r: Dictionary) -> Dictionary:
	var type := str(r.name).strip_edges()
	if not ClassDB.class_exists(type):
		var near := _near(type, Array(ClassDB.get_class_list()))
		return _bad("Godot has no class \"%s\".%s" % [type, " Did you mean %s?" % ", ".join(near) if near else ""])
	var word := str(r.get("find", "")).to_lower()
	var fits := func(x: String): return word.is_empty() or x.to_lower().contains(word)
	var typed := func(p: Dictionary): return str(p.get("class_name")) if p.get("class_name") else ("Variant" if p.type == TYPE_NIL else type_string(p.type))
	var plain := word.is_empty()
	var props: Array = []
	for p in ClassDB.class_get_property_list(type, plain):
		if not p.usage & (PROPERTY_USAGE_CATEGORY | PROPERTY_USAGE_GROUP | PROPERTY_USAGE_SUBGROUP | PROPERTY_USAGE_INTERNAL) and fits.call(p.name): props.append("%s: %s" % [p.name, typed.call(p)])
	var calls: Array = []
	for m in ClassDB.class_get_method_list(type, plain):
		if fits.call(m.name) and not (m.name.begins_with("set_") or m.name.begins_with("get_") and plain): calls.append("%s(%s) -> %s" % [m.name, ", ".join(m.args.map(func(a): return "%s: %s" % [a.name, typed.call(a)])), "void" if m.return.type == TYPE_NIL else typed.call(m.return)])
	var signals: Array = []
	for s in ClassDB.class_get_signal_list(type, plain):
		if fits.call(s.name): signals.append("%s(%s)" % [s.name, ", ".join(s.args.map(func(a): return a.name))])
	return {"class": type, "parent": ClassDB.get_parent_class(type), "properties": props.slice(0, 70), "methods": calls.slice(0, 60), "signals": signals.slice(0, 30)}


## Free-form code. LocAI only asks for this when the person allowed models the whole computer.
func _code(r: Dictionary) -> Dictionary:
	var body := str(r.code)
	var s := GDScript.new()
	s.source_code = body if body.contains("func run(") else "extends RefCounted\nfunc run(editor):\n" + body.indent("\t") + "\n\treturn null\n"
	if not s.source_code.contains("@tool"): s.source_code = "@tool\n" + s.source_code
	heard.start()
	var answer: Variant = null
	if s.reload() == OK: answer = await s.new().run(self)
	var errors := heard.stop()
	EditorInterface.save_all_scenes()
	return {"errors": errors, "value": "" if answer == null else str(answer)}

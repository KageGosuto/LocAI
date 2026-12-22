extends Node2D
## Counts the lanterns and the time.

var _lit := 0
var _time := 0.0
var _count := 0


func _ready() -> void:
	for lantern in get_tree().get_nodes_in_group("lanterns"):
		_count += 1
		lantern.lit.connect(_on_lit)


func _process(delta: float) -> void:
	if _lit < _count:
		_time += delta
		$Words.text = "Lanterns: %d of %d" % [_lit, _count]
	if Input.is_action_just_pressed("again"):
		get_tree().reload_current_scene()


func _on_lit() -> void:
	_lit += 1
	$Chime.ring(440.0 * pow(2.0, _lit * 2.0 / 12.0))
	if _lit == _count:
		$Words.text = "Every lantern is lit, in %d seconds. Press R to play again." % int(_time)

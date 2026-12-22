extends Node3D
## Counts the bells and lets the camera follow the buoy.

const BEHIND := Vector3(0.0, 11.0, 14.0)

var _rung := 0
var _count := 0
var _time := 0.0


func _ready() -> void:
	for bell in get_tree().get_nodes_in_group("bells"):
		_count += 1
		bell.rung.connect(_on_rung)


func _process(delta: float) -> void:
	$Camera.position = $Camera.position.lerp($Buoy.position + BEHIND, 1.0 - exp(-4.0 * delta))
	if _rung < _count:
		_time += delta
		$Words.text = "Bells: %d of %d" % [_rung, _count]
	if Input.is_action_just_pressed("again"):
		get_tree().reload_current_scene()


func _on_rung() -> void:
	_rung += 1
	$Chime.ring(330.0 * pow(2.0, _rung * 2.0 / 12.0))
	if _rung == _count:
		$Words.text = "The garden is awake, in %d seconds. Press R to play again." % int(_time)

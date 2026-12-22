extends Area3D
## Rings the first time the buoy comes close.

signal rung

var done := false


func _ready() -> void:
	body_entered.connect(_on_body_entered)


func _on_body_entered(body: Node3D) -> void:
	if done or not body is RigidBody3D:
		return
	done = true
	var gold := StandardMaterial3D.new()
	gold.albedo_color = Color("#ffc94d")
	gold.emission_enabled = true
	gold.emission = Color("#a86a10")
	$Cup.material_override = gold
	var swing := create_tween()
	for angle in [0.5, -0.4, 0.25, -0.12, 0.0]:
		swing.tween_property($Cup, "rotation:z", angle, 0.16)
	rung.emit()

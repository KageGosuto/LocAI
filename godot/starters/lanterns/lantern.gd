extends Area2D
## Lights up the first time Pip touches it.

signal lit

var burning := false


func _ready() -> void:
	body_entered.connect(_on_body_entered)


func _on_body_entered(body: Node2D) -> void:
	if burning or not body is CharacterBody2D:
		return
	burning = true
	$Glow.visible = true
	$Flame.color = Color("#ffd97a")
	$Glow.scale = Vector2.ZERO
	create_tween().set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT).tween_property($Glow, "scale", Vector2.ONE, 0.5)
	lit.emit()

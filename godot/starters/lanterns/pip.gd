extends CharacterBody2D
## Pip runs and hops. A short press makes a small hop.

const SPEED := 230.0
const HOP := 520.0
const GRAVITY := 1150.0

var _since_ground := 0.0
var _start: Vector2

@onready var look: Node2D = $Look


func _ready() -> void:
	_start = position


func _physics_process(delta: float) -> void:
	_since_ground = 0.0 if is_on_floor() else _since_ground + delta
	velocity.y += GRAVITY * delta
	# Pip may still hop just after leaving a ledge, which feels fairer.
	if Input.is_action_just_pressed("jump") and _since_ground < 0.1:
		velocity.y = -HOP
		_since_ground = 1.0
	if Input.is_action_just_released("jump") and velocity.y < 0.0:
		velocity.y *= 0.5
	var way := Input.get_axis("left", "right")
	velocity.x = move_toward(velocity.x, way * SPEED, 1800.0 * delta)
	move_and_slide()
	position.x = clampf(position.x, 14.0, 946.0)
	if way != 0.0:
		look.scale.x = signf(way)
	look.rotation = velocity.x * 0.0005
	if position.y > 700.0:
		position = _start
		velocity = Vector2.ZERO

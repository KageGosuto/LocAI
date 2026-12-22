extends RigidBody3D
## The buoy is pushed, and rolls because it is round. It floats back to the middle when it falls into the sea.

const PUSH := 9.0

var _start: Vector3


func _ready() -> void:
	_start = position


func _physics_process(_delta: float) -> void:
	var way := Input.get_vector("left", "right", "forward", "back")
	apply_central_force(Vector3(way.x, 0.0, way.y) * PUSH)


func _integrate_forces(state: PhysicsDirectBodyState3D) -> void:
	if state.transform.origin.y < -2.5:
		state.transform = Transform3D(Basis.IDENTITY, _start)
		state.linear_velocity = Vector3.ZERO
		state.angular_velocity = Vector3.ZERO

extends SceneTree
# Abre o jogo.tscn que saiu junto do .glb e confere versões de longe, colisão e imagens.
var bad := false

func check(ok: bool, text: String) -> void:
	print(("OK " if ok else "FALHA ") + text)
	bad = bad or not ok

func hit(from: Vector3, to: Vector3) -> Dictionary:
	return root.world_3d.direct_space_state.intersect_ray(PhysicsRayQueryParameters3D.create(from, to))

func _init() -> void:
	var game: Node3D = load("res://jogo.tscn").instantiate()
	root.add_child(game)
	await physics_frame
	await physics_frame

	var near: GeometryInstance3D = game.get_node("casa/casa_paredes")
	var far: GeometryInstance3D = near.get_node(near.visibility_parent)
	check(far.name == "casa_LOD1" and far.visible and far.visibility_range_begin > 5.0, "versão de longe ligada: %s a partir de %.1f m" % [far.name, far.visibility_range_begin])
	var last: GeometryInstance3D = far.get_node(far.visibility_parent)
	check(last.visibility_range_begin > far.visibility_range_begin and last.mesh.get_surface_count() == 1, "%s a partir de %.1f m, num desenho só" % [last.name, last.visibility_range_begin])

	# A bola tem raio 1 e está em (6, 1, 0), dentro de um grupo com escala 2.
	var h := hit(Vector3(6, 10, 0), Vector3(6, -10, 0))
	check(h and h.collider is StaticBody3D and absf(h.position.y - 2.0) < 0.05, "a bola segura o raio em y = %.2f" % (h.position.y if h else -1.0))
	# O arco segue a forma: passa pelo vão e bate no pilar.
	check(hit(Vector3(12, 0.5, 5), Vector3(12, 0.5, -5)).is_empty(), "o vão do arco deixa passar")
	h = hit(Vector3(11, 0.5, 5), Vector3(11, 0.5, -5))
	check(h and h.collider is StaticBody3D, "o pilar do arco segura")
	check(hit(Vector3(20, 0.5, 5), Vector3(20, 0.5, -5)).is_empty(), "sem colisão pedida, atravessa")
	var shapes := game.find_children("*", "CollisionShape3D", true, false)
	print("  %d formas: %s" % [shapes.size(), ", ".join(shapes.map(func(s): return s.shape.get_class()))])

	var textured := 0
	for m in game.find_children("*", "MeshInstance3D", true, false):
		for i in m.mesh.get_surface_count():
			var mat = m.mesh.surface_get_material(i)
			if mat is BaseMaterial3D and mat.albedo_texture and mat.albedo_texture.get_width() > 0:
				textured += 1
	check(textured > 0, "imagens comprimidas (WebP) abertas em %d desenhos" % textured)
	quit(1 if bad else 0)

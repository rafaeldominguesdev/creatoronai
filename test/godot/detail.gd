# Refaz a inclinação da bola leve com o que a Godot importou (relevo, tangente e encaixe) e compara com a de uma bola de verdade.
extends SceneTree

func find_mesh(node: Node, wanted: String) -> MeshInstance3D:
	if node is MeshInstance3D and node.name == wanted:
		return node
	for child in node.get_children():
		var hit = find_mesh(child, wanted)
		if hit != null:
			return hit
	return null

func _init():
	var root: Node = load("res://bake-bola.glb").instantiate()
	var m := find_mesh(root, "quina")
	var mat: BaseMaterial3D = m.mesh.surface_get_material(0)
	if not mat.normal_enabled or mat.normal_texture == null:
		print("FALHA detalhe: a peça chegou sem relevo")
		quit(1)
		return
	var img: Image = mat.normal_texture.get_image()
	if img.is_compressed():
		img.decompress()
	var a = m.mesh.surface_get_arrays(0)
	var before := 0.0
	var after := 0.0
	var count := 0
	var index = a[Mesh.ARRAY_INDEX]
	for t in range(0, index.size(), 3):
		var p := Vector3()
		var n := Vector3()
		var g := Vector3()
		var uv := Vector2()
		var w := 1.0
		for k in 3:
			var i = index[t + k]
			p += a[Mesh.ARRAY_VERTEX][i] / 3.0
			n += a[Mesh.ARRAY_NORMAL][i]
			uv += a[Mesh.ARRAY_TEX_UV][i] / 3.0
			g += Vector3(a[Mesh.ARRAY_TANGENT][i * 4], a[Mesh.ARRAY_TANGENT][i * 4 + 1], a[Mesh.ARRAY_TANGENT][i * 4 + 2])
			w = a[Mesh.ARRAY_TANGENT][i * 4 + 3]
		n = n.normalized()
		g = g.normalized()
		var c := img.get_pixel(int(uv.x * img.get_width()), int(uv.y * img.get_height()))
		var x := c.r * 2.0 - 1.0
		var y := c.g * 2.0 - 1.0
		var z := sqrt(maxf(0.0, 1.0 - x * x - y * y))
		# A mesma conta do desenho da Godot.
		var made := (g * x + n.cross(g) * w * y + n * z).normalized()
		before += n.angle_to(p.normalized())
		after += made.angle_to(p.normalized())
		count += 1
	before = rad_to_deg(before / count)
	after = rad_to_deg(after / count)
	var ok := after < 2.0
	print("OK " if ok else "FALHA ", "detalhe: relevo na Godot erra ", snappedf(after, 0.01), " graus (só a malha: ", snappedf(before, 0.01), ")")
	root.free()
	quit(0 if ok else 1)

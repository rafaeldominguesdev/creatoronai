# Compara o mesmo modelo em .glb e em .fbx dentro da Godot (que lê .fbx por outro caminho, o ufbx):
# triângulos, lugar no mundo, cores, metal, aspereza, imagens, luzes, ossos e a pose no meio de cada animação.
extends SceneTree

func find_all(node: Node, type: String, acc: Array) -> Array:
	if node.is_class(type):
		acc.append(node)
	for child in node.get_children():
		find_all(child, type, acc)
	return acc

# Fora do quadro de desenho a Godot não calcula o lugar no mundo: soma os pais aqui.
func place(n: Node3D) -> Transform3D:
	var p = n.get_parent()
	return place(p) * n.transform if p is Node3D else n.transform

func whole(skel: Skeleton3D, b: int) -> Transform3D:
	var t := skel.get_bone_pose(b)
	var p := skel.get_bone_parent(b)
	return whole(skel, p) * t if p >= 0 else place(skel) * t

func measure(path: String) -> Dictionary:
	var packed = load(path)
	if packed == null:
		return {}
	var root: Node = packed.instantiate()
	get_root().add_child(root)
	var out := {"tris": 0, "mats": {}, "lights": {}, "bones": {}, "anims": {}, "boxes": {}, "rest": {}}
	for m in find_all(root, "MeshInstance3D", []):
		var here := place(m)
		var skel: Skeleton3D = m.get_node_or_null(m.skeleton) if m.skin != null else null
		var mats := []
		if skel != null:
			for i in m.skin.get_bind_count():
				var b: int = m.skin.get_bind_bone(i)
				if b < 0:
					b = skel.find_bone(m.skin.get_bind_name(i))
				mats.append(whole(skel, b) * m.skin.get_bind_pose(i))
		var box := AABB()
		var fresh := true
		for s in m.mesh.get_surface_count():
			var a = m.mesh.surface_get_arrays(s)
			out.tris += a[Mesh.ARRAY_INDEX].size() / 3
			var per: int = a[Mesh.ARRAY_BONES].size() / a[Mesh.ARRAY_VERTEX].size() if skel != null else 0
			for v in a[Mesh.ARRAY_VERTEX].size():
				var p: Vector3 = a[Mesh.ARRAY_VERTEX][v]
				if skel == null:
					p = here * p
				else:
					var q := Vector3.ZERO
					for k in per:
						var w: float = a[Mesh.ARRAY_WEIGHTS][v * per + k]
						if w > 0.0:
							q += (mats[a[Mesh.ARRAY_BONES][v * per + k]] * p) * w
					p = q
				if fresh:
					box = AABB(p, Vector3.ZERO)
					fresh = false
				else:
					box = box.expand(p)
			var mat = m.get_active_material(s)
			if mat is BaseMaterial3D:
				# Vidro do .fbx: a cor e parte da transparência vêm numa imagem lisa.
				var tone: Color = mat.albedo_color
				if mat.albedo_texture != null and mat.albedo_texture.get_width() == 4:
					var dot: Image = mat.albedo_texture.get_image()
					dot.decompress()
					tone *= dot.get_pixel(1, 1)
				out.mats[mat.resource_name if mat.resource_name != "" else "?"] = {
					"color": tone, "metal": mat.metallic, "rough": mat.roughness, "glow": mat.emission if mat.emission_enabled else Color.BLACK, "force": mat.emission_energy_multiplier if mat.emission_enabled else 0.0,
					"see": mat.transparency != 0,
					"maps": [mat.albedo_texture != null and mat.albedo_texture.get_width() > 4, mat.normal_texture != null, mat.roughness_texture != null, mat.metallic_texture != null, mat.emission_texture != null],
					"channels": [mat.roughness_texture_channel, mat.metallic_texture_channel]}
		out.boxes[str(m.name)] = box
	# O alcance fica de fora: a Godot não lê esse valor do .fbx.
	for l in find_all(root, "Light3D", []):
		out.lights[str(l.name)] = [l.get_class(), l.light_color, l.light_energy, 0.0, -place(l).basis.z.normalized(), place(l).origin, l.spot_angle if l is SpotLight3D else 0.0]
	var skels = find_all(root, "Skeleton3D", [])
	for s in skels:
		for b in s.get_bone_count():
			out.rest[s.get_bone_name(b)] = whole(s, b).origin
	for p in find_all(root, "AnimationPlayer", []):
		for name in p.get_animation_list():
			var length: float = p.get_animation(name).length
			# O que a animação anterior mexeu não pode sobrar nesta.
			for s in skels:
				s.reset_bone_poses()
			p.play(name)
			var poses := []
			for part in [0.0, 0.3, 0.6]:
				# Num quadro inteiro: a Godot refaz a animação a 30 quadros por segundo ao importar.
				p.seek(roundf(length * part * 30.0) / 30.0, true)
				var pose := {}
				for s in skels:
					for b in s.get_bone_count():
						pose[s.get_bone_name(b)] = whole(s, b).origin
				poses.append(pose)
			out.anims[str(name)] = [length, poses]
	root.free()
	return out

func far(a: Dictionary, b: Dictionary) -> float:
	var worst := 0.0
	for k in a:
		worst = maxf(worst, a[k].distance_to(b[k]) if b.has(k) else 999.0)
	return worst

func _init():
	var base: String = OS.get_cmdline_user_args()[0]
	var a := measure("res://" + base + ".glb")
	var b := measure("res://" + base + "-fbx.fbx")
	var ok := true
	if a.is_empty() or b.is_empty():
		print("FALHA ", base, ": não carregou")
		quit(1)
		return
	var bad := func(what: String, x, y):
		print("  ", what, ": glb ", x, ", fbx ", y)
	if a.tris != b.tris:
		bad.call("triângulos", a.tris, b.tris)
		ok = false
	for k in a.boxes:
		if not b.boxes.has(k):
			bad.call("malha " + k, "tem", b.boxes.keys())
			ok = false
			continue
		var gap: float = maxf(a.boxes[k].position.distance_to(b.boxes[k].position), a.boxes[k].end.distance_to(b.boxes[k].end))
		if gap > 0.001:
			bad.call("lugar de " + k, a.boxes[k], b.boxes[k])
			ok = false
	for k in a.mats:
		var x = a.mats[k]
		var y = b.mats.get(k)
		if y == null:
			bad.call("material " + k, "tem", b.mats.keys())
			ok = false
			continue
		var tint = func(p, q): return maxf(absf(p.r - q.r), maxf(absf(p.g - q.g), absf(p.b - q.b)))
		if tint.call(x.color, y.color) > 0.01 or absf(x.color.a - y.color.a) > 0.01 or tint.call(x.glow, y.glow) > 0.01 or absf(x.force - y.force) > 0.01 or x.see != y.see or x.maps[0] != y.maps[0] or x.maps[1] != y.maps[1] or x.maps[4] != y.maps[4] or (not x.maps[2] and (absf(x.metal - y.metal) > 0.01 or absf(x.rough - y.rough) > 0.01)) or (x.maps[2] and not y.maps[2]):
			bad.call("material " + k, x, y)
			ok = false
	for k in a.lights:
		var x = a.lights[k]
		var y = b.lights.get(k)
		if y == null or x[0] != y[0] or x[5].distance_to(y[5]) > 0.001 or x[4].distance_to(y[4]) > 0.01 or not x[1].is_equal_approx(y[1]) or absf(x[2] - y[2]) > 0.01 * x[2] or absf(x[6] - y[6]) > 0.1:
			bad.call("luz " + k, x, y)
			ok = false
	var rest := far(a.rest, b.rest)
	if rest > 0.001 or a.rest.size() != b.rest.size():
		bad.call("ossos em repouso", a.rest.size(), [b.rest.size(), rest])
		ok = false
	var worst := 0.0
	for k in a.anims:
		if not b.anims.has(k):
			bad.call("animação " + k, "tem", b.anims.keys())
			ok = false
			continue
		if absf(a.anims[k][0] - b.anims[k][0]) > 0.02:
			bad.call("duração de " + k, a.anims[k][0], b.anims[k][0])
			ok = false
		for i in 3:
			worst = maxf(worst, far(a.anims[k][1][i], b.anims[k][1][i]))
	if worst > 0.006:
		for k in a.anims:
			for i in 3:
				for n in a.anims[k][1][i]:
					var d: float = a.anims[k][1][i][n].distance_to(b.anims[k][1][i].get(n, Vector3.INF))
					if d > 0.006:
						print("  ", k, " momento ", i, ", osso ", n, ": ", snappedf(d * 1000.0, 0.1), " mm")
		ok = false
	print("  ", a.tris, " triângulos, ", a.boxes.size(), " malhas, ", a.mats.size(), " materiais, ", a.lights.size(), " luzes, ", a.rest.size(), " ossos, ", a.anims.size(), " animações, maior diferença de pose ", snappedf(worst * 1000.0, 0.01), " mm")
	print("OK fbx igual ao glb " if ok else "FALHA fbx ", base)
	quit(0 if ok else 1)

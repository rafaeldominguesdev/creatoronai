# Confere a pele que dobra dentro da Godot: calcula onde cada vértice vai parar em várias poses
# e exige movimento contínuo e nenhuma aresta esticada demais no braço.
extends SceneTree

func find_all(node: Node, type: String, acc: Array) -> Array:
	if node.is_class(type):
		acc.append(node)
	for child in node.get_children():
		find_all(child, type, acc)
	return acc

# Em modo script a Godot só atualiza a pose global no quadro seguinte: soma os pais aqui.
func whole(skel: Skeleton3D, b: int) -> Transform3D:
	var t := skel.get_bone_pose(b)
	var p := skel.get_bone_parent(b)
	return whole(skel, p) * t if p >= 0 else t

func check(path: String) -> bool:
	var root: Node = load(path).instantiate()
	get_root().add_child(root)
	var skel: Skeleton3D = find_all(root, "Skeleton3D", [])[0]
	var player: AnimationPlayer = find_all(root, "AnimationPlayer", [])[0]
	var ok := true
	for mi in find_all(root, "MeshInstance3D", []):
		if mi.skin == null:
			continue
		var skin: Skin = mi.skin
		var bones := []
		var arm := {}
		for i in skin.get_bind_count():
			var b: int = skin.get_bind_bone(i)
			if b < 0:
				b = skel.find_bone(skin.get_bind_name(i))
			bones.append(b)
			if "forearm" in skel.get_bone_name(b):
				arm[i] = true
		# Vértices que o antebraço puxa, com os pesos.
		var pos := []
		var infl := []
		var shared := 0
		var edges := []
		for s in mi.mesh.get_surface_count():
			var a = mi.mesh.surface_get_arrays(s)
			var per: int = a[Mesh.ARRAY_BONES].size() / a[Mesh.ARRAY_VERTEX].size()
			var local := {}
			for v in a[Mesh.ARRAY_VERTEX].size():
				var list := []
				var mine := 0.0
				var sum := 0.0
				for k in per:
					var w: float = a[Mesh.ARRAY_WEIGHTS][v * per + k]
					if w <= 0.0:
						continue
					sum += w
					var j: int = a[Mesh.ARRAY_BONES][v * per + k]
					list.append([j, w])
					if arm.has(j):
						mine += w
				if absf(sum - 1.0) > 0.01:
					print("  peso soma ", sum)
					ok = false
				if mine < 0.05:
					continue
				if mine < 0.95:
					shared += 1
				local[v] = pos.size()
				pos.append(a[Mesh.ARRAY_VERTEX][v])
				infl.append(list)
			var idx = a[Mesh.ARRAY_INDEX]
			for t in range(0, idx.size(), 3):
				for e in [[0, 1], [1, 2], [2, 0]]:
					var x: int = idx[t + e[0]]
					var y: int = idx[t + e[1]]
					if x < y and local.has(x) and local.has(y):
						edges.append([local[x], local[y]])
		# Malha sem braço (o rosto que se mexe): não há o que conferir aqui.
		if pos.is_empty():
			continue
		if shared < 20:
			print("FALHA ", path, ": só ", shared, " vértices divididos entre ossos do braço")
			ok = false
		for name in player.get_animation_list():
			var length: float = player.get_animation(name).length
			var steps := 40
			var last := []
			var fastest := 0.0
			var stretch := 0.0
			var travel := 0.0
			var first := []
			player.play(name)
			for i in steps + 1:
				player.seek(minf(length * i / steps, length - 0.0001), true)
				var mats := []
				for b in bones.size():
					mats.append(whole(skel, bones[b]) * skin.get_bind_pose(b))
				var now := []
				for v in pos.size():
					var p := Vector3.ZERO
					for w in infl[v]:
						p += (mats[w[0]] * pos[v]) * w[1]
					now.append(p)
				if i == 0:
					first = now
				else:
					for v in now.size():
						fastest = maxf(fastest, now[v].distance_to(last[v]))
						travel = maxf(travel, now[v].distance_to(first[v]))
				for e in edges:
					var rest: float = pos[e[0]].distance_to(pos[e[1]])
					if rest > 0.004:
						stretch = maxf(stretch, now[e[0]].distance_to(now[e[1]]) / rest)
				last = now
			var good: bool = fastest < 0.12 and stretch < 2.5 and travel > 0.001
			print("  ", name, ": antebraço com ", pos.size(), " vértices (", shared, " divididos), anda até ", snappedf(travel, 0.001), " m, maior passo ", snappedf(fastest, 0.001), " m, aresta estica até ", snappedf(stretch, 0.01), "x")
			ok = ok and good
	print("  ", skel.get_bone_count(), " ossos")
	print("OK pele " if ok else "FALHA pele ", path)
	root.free()
	return ok

func _init():
	var ok := true
	for path in OS.get_cmdline_user_args():
		ok = check("res://" + path) and ok
	quit(0 if ok else 1)

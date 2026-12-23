# Toca as animações dentro da Godot: as formas (expressões) precisam andar na malha, as que repetem
# precisam vir marcadas, e o personagem trazido de fora precisa continuar com esqueleto e movimento.
extends SceneTree

func find_all(node: Node, type: String, acc: Array) -> Array:
	if node.is_class(type):
		acc.append(node)
	for child in node.get_children():
		find_all(child, type, acc)
	return acc

func values(meshes: Array) -> Array:
	var out := []
	for m in meshes:
		for i in m.get_blend_shape_count():
			out.append(snappedf(m.get_blend_shape_value(i), 0.001))
	return out

func check(path: String, face: Array, bones: Array, looped: Array) -> bool:
	var packed = load(path)
	if packed == null:
		print("FALHA ", path, ": não carregou")
		return false
	var root: Node = packed.instantiate()
	get_root().add_child(root)
	var meshes = find_all(root, "MeshInstance3D", [])
	var skels = find_all(root, "Skeleton3D", [])
	var player: AnimationPlayer = find_all(root, "AnimationPlayer", [])[0]
	var ok := true
	var pose := func():
		var out := []
		for s in skels:
			for i in s.get_bone_count():
				out.append(s.get_bone_pose(i))
		return out
	for name in player.get_animation_list():
		var a: Animation = player.get_animation(name)
		player.play(name)
		player.seek(0.0, true)
		var v0 = values(meshes)
		var b0 = pose.call()
		var moves_face := false
		var moves_bones := false
		for i in range(1, 25):
			player.seek(a.length * i / 25.0, true)
			moves_face = moves_face or values(meshes) != v0
			moves_bones = moves_bones or pose.call() != b0
		var again := a.loop_mode != Animation.LOOP_NONE
		print("  ", name, ": ", snappedf(a.length, 0.01), "s, expressão mexe: ", moves_face, ", ossos mexem: ", moves_bones, ", repete: ", again)
		if (face.has(String(name)) and not moves_face) or (bones.has(String(name)) and not moves_bones) or looped.has(String(name)) != again:
			print("FALHA ", path, ": ", name)
			ok = false
	for n in face + bones + looped:
		if not player.has_animation(n):
			print("FALHA ", path, ": falta ", n, " em ", player.get_animation_list())
			ok = false
	print("OK " if ok else "FALHA ", path, ": ", skels.size(), " esqueleto(s), ", meshes.size(), " malha(s)")
	root.free()
	return ok

func _init():
	var ok = check("res://formas.glb", ["idle", "alegre", "pula"], ["idle", "walk", "run", "alegre", "irma_walk"], ["alegre", "idle", "walk", "run", "irma_idle", "irma_walk", "irma_run"])
	if ResourceLoader.exists("res://fora-volta.glb"):
		ok = check("res://fora-volta.glb", ["fala"], ["fala", "walk"], ["idle", "walk", "run"]) and ok
	quit(0 if ok else 1)

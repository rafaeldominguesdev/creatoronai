# Importa cada .glb, confere o que a Godot enxergou e imprime uma linha "OK" ou "FALHA".
extends SceneTree

func find_all(node: Node, type: String, acc: Array) -> Array:
	if node.is_class(type):
		acc.append(node)
	for child in node.get_children():
		find_all(child, type, acc)
	return acc

func check(path: String, want_bones: int, want_anim: String) -> bool:
	var packed = load(path)
	if packed == null:
		print("FALHA ", path, ": não carregou")
		return false
	var root: Node = packed.instantiate()
	var meshes = find_all(root, "MeshInstance3D", [])
	var skeletons = find_all(root, "Skeleton3D", [])
	var players = find_all(root, "AnimationPlayer", [])
	var bones = 0
	for s in skeletons:
		bones += s.get_bone_count()
	var anims: Array = []
	for p in players:
		anims.append_array(p.get_animation_list())
	var aabb_ok = true
	for m in meshes:
		if m.mesh == null or m.mesh.get_surface_count() == 0:
			aabb_ok = false
	print(path, ": ", meshes.size(), " malha(s), ", skeletons.size(), " esqueleto(s) com ", bones, " ossos, animações ", anims)
	var ok = meshes.size() > 0 and aabb_ok and bones == want_bones
	if want_anim != "":
		ok = ok and anims.has(want_anim)
		if ok:
			# Toca a animação e confere que o osso da perna realmente gira.
			var player: AnimationPlayer = players[0]
			var skel: Skeleton3D = skeletons[0]
			get_root().add_child(root)
			var leg = skel.find_bone("leg_l")
			player.play(want_anim)
			player.seek(0.25, true)
			var angle = rad_to_deg(skel.get_bone_pose_rotation(leg).get_euler().x)
			print("  perna em 0.25s: ", snappedf(angle, 0.1), "°")
			# A Godot reamostra a animação a 30 qps na importação, então 0.25s cai entre quadros.
			ok = ok and absf(angle - 30.0) < 3.0
	print("OK" if ok else "FALHA", " ", path)
	if root.is_inside_tree():
		root.get_parent().remove_child(root)
	root.free()
	return ok

func _init():
	var ok = check("res://espada.glb", 0, "")
	ok = check("res://boneco.glb", 7, "walk") and ok
	quit(0 if ok else 1)

# Importa cada .glb passado depois de "--", confere o que a Godot enxergou e imprime "OK" ou "FALHA".
# Arquivo com animação: cada animação precisa mexer pelo menos um osso entre o começo e 1/4 dela.
extends SceneTree

func find_all(node: Node, type: String, acc: Array) -> Array:
	if node.is_class(type):
		acc.append(node)
	for child in node.get_children():
		find_all(child, type, acc)
	return acc

# Pose de todos os esqueletos: uma cena pode ter vários (baú, personagens), e cada animação mexe só o seu.
func pose(skels: Array) -> Array:
	var out := []
	for skel in skels:
		for i in skel.get_bone_count():
			out.append(skel.get_bone_pose(i))
	return out

func check(path: String) -> bool:
	var packed = load(path)
	if packed == null:
		print("FALHA ", path, ": não carregou")
		return false
	var root: Node = packed.instantiate()
	get_root().add_child(root)
	var meshes = find_all(root, "MeshInstance3D", [])
	var skeletons = find_all(root, "Skeleton3D", [])
	var players = find_all(root, "AnimationPlayer", [])
	var bones := 0
	for s in skeletons:
		bones += s.get_bone_count()
	var ok := meshes.size() > 0
	for m in meshes:
		ok = ok and m.mesh != null and m.mesh.get_surface_count() > 0
	var anims := []
	for p in players:
		for a in p.get_animation_list():
			anims.append(a)
			if skeletons.is_empty():
				ok = false
				continue
			var anim: Animation = p.get_animation(a)
			p.play(a)
			p.seek(0.0, true)
			var start = pose(skeletons)
			p.seek(anim.length / 4.0, true)
			var moved = pose(skeletons) != start
			print("  ", a, ": ", snappedf(anim.length, 0.01), "s, ", anim.get_track_count(), " trilhas, mexe os ossos: ", moved)
			ok = ok and moved
	# Material inteligente: um material por peça, com UV e as imagens de cor, rugosidade/metal e relevo.
	var smart := 0
	for m in meshes:
		for s in m.mesh.get_surface_count():
			var mat = m.mesh.surface_get_material(s)
			if mat == null or not mat.get_meta("extras", {}).has("smart"):
				continue
			smart += 1
			var full = mat is BaseMaterial3D and mat.albedo_texture != null and mat.roughness_texture != null and mat.metallic_texture != null and mat.normal_texture != null
			if not full or not (m.mesh.surface_get_format(s) & Mesh.ARRAY_FORMAT_TEX_UV):
				print("  ", m.name, ": material inteligente sem alguma textura")
				ok = false
	if path.ends_with("materiais.glb") and smart != 9:
		print("  esperava 9 peças com material inteligente, vieram ", smart)
		ok = false
	if smart > 0:
		print("  ", smart, " peça(s) com material inteligente: cor, rugosidade/metal e relevo")
	# Luzes: cor e força precisam chegar iguais às do app.
	var lights = find_all(root, "Light3D", [])
	var seen := {}
	for l in lights:
		var reach = l.omni_range if l is OmniLight3D else (l.spot_range if l is SpotLight3D else 0.0)
		seen[l.name] = [l.get_class(), l.light_color.to_html(false), snappedf(l.light_energy, 0.01), snappedf(reach, 0.01)]
		print("  luz ", l.name, ": ", seen[l.name])
	if path.ends_with("luzes.glb"):
		var want := {
			"brasa": ["OmniLight3D", "ff8000", 25.0, 9.0],
			"farol": ["SpotLight3D", "ffffff", 60.0, 15.0],
			"lua": ["DirectionalLight3D", "9db8ff", 0.5, 0.0],
			"tocha_luz": ["OmniLight3D", "ff9a4a", 8.0, 9.0],
		}
		for n in want:
			if str(seen.get(n)) != str(want[n]):
				print("  luz ", n, " deveria ser ", want[n])
				ok = false
	print("  ", meshes.size(), " malha(s), ", skeletons.size(), " esqueleto(s) com ", bones, " ossos")
	print("OK " if ok else "FALHA ", path)
	root.get_parent().remove_child(root)
	root.free()
	return ok

func _init():
	var ok := true
	for path in OS.get_cmdline_user_args():
		ok = check("res://" + path) and ok
	quit(0 if ok else 1)

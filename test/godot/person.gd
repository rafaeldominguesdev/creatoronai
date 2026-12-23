# Pessoa nos três detalhes: as expressões e os ossos andam nas animações. De longe: a troca vem ligada
# e a malha leve acompanha a de perto em cada pose.
extends SceneTree
var bad := false

func check(ok: bool, text: String) -> void:
	print(("OK " if ok else "FALHA ") + text)
	bad = bad or not ok

func whole(skel: Skeleton3D, b: int) -> Transform3D:
	var t := skel.get_bone_pose(b)
	var p := skel.get_bone_parent(b)
	return whole(skel, p) * t if p >= 0 else t

# Caixa da malha já dobrada pelos ossos.
func posed(m: MeshInstance3D, skel: Skeleton3D) -> AABB:
	var mats := []
	for i in m.skin.get_bind_count():
		var b := m.skin.get_bind_bone(i)
		if b < 0:
			b = skel.find_bone(m.skin.get_bind_name(i))
		mats.append(whole(skel, b) * m.skin.get_bind_pose(i))
	var box := AABB()
	var first := true
	for s in m.mesh.get_surface_count():
		var a = m.mesh.surface_get_arrays(s)
		var per: int = a[Mesh.ARRAY_BONES].size() / a[Mesh.ARRAY_VERTEX].size()
		for v in a[Mesh.ARRAY_VERTEX].size():
			var p := Vector3.ZERO
			for k in per:
				var w: float = a[Mesh.ARRAY_WEIGHTS][v * per + k]
				if w > 0.0:
					p += (mats[a[Mesh.ARRAY_BONES][v * per + k]] * a[Mesh.ARRAY_VERTEX][v]) * w
			if first:
				box = AABB(p, Vector3.ZERO)
				first = false
			else:
				box = box.expand(p)
	return box

func _init() -> void:
	for kind in ["mobile", "normal", "high"]:
		var one: Node = load("res://pessoa-%s.glb" % kind).instantiate()
		root.add_child(one)
		var skel: Skeleton3D = one.find_children("*", "Skeleton3D", true, false)[0]
		var face: MeshInstance3D = one.find_children("*_rosto", "MeshInstance3D", true, false)[0]
		var player: AnimationPlayer = one.find_children("*", "AnimationPlayer", true, false)[0]
		var blink := 0.0
		player.play("idle")
		for i in 60:
			player.seek(player.current_animation_length * i / 60.0, true)
			blink = maxf(blink, face.get_blend_shape_value(face.find_blend_shape_by_name("piscar")))
		player.play("run")
		player.seek(0.0, true)
		var knee := skel.find_bone("pessoa_shin_l")
		var from := skel.get_bone_pose_rotation(knee)
		var turn := 0.0
		for i in 20:
			player.seek(player.current_animation_length * i / 20.0, true)
			turn = maxf(turn, rad_to_deg(from.angle_to(skel.get_bone_pose_rotation(knee))))
		check(skel.get_bone_count() == 21 and face.get_blend_shape_count() == 6 and blink > 0.5 and turn > 20.0, "%s: %d ossos, %d expressões, piscada até %.2f, joelho gira %.0f graus" % [kind, skel.get_bone_count(), face.get_blend_shape_count(), blink, turn])
		one.free()

	var far: Node = load("res://pessoa-longe.tscn").instantiate()
	root.add_child(far)
	var skel: Skeleton3D = far.get_node("pessoa/Skeleton3D")
	var near: MeshInstance3D = skel.get_node("pessoa_mesh")
	var face: MeshInstance3D = skel.get_node("pessoa_rosto")
	var one: MeshInstance3D = near.get_node(near.visibility_parent)
	var two: MeshInstance3D = one.get_node(one.visibility_parent)
	check(face.get_node(face.visibility_parent) == one and one.visible and two.visible and one.mesh.get_surface_count() == 1 and one.visibility_range_begin > 4.0 and two.visibility_range_begin > one.visibility_range_begin, "de longe ligada: %.1f m e %.1f m, um desenho cada" % [one.visibility_range_begin, two.visibility_range_begin])
	var player: AnimationPlayer = far.find_children("*", "AnimationPlayer", true, false)[0]
	var worst := 0.0
	for name in ["walk", "run"]:
		player.play(name)
		for i in 8:
			player.seek(player.current_animation_length * i / 8.0, true)
			var a := posed(near, skel)
			for m in [one, two]:
				var b := posed(m, skel)
				worst = maxf(worst, maxf((a.position - b.position).length(), (a.end - b.end).length()))
	check(worst < 0.05, "andando e correndo, a de longe segue a de perto (diferença até %.3f m)" % worst)
	quit(1 if bad else 0)

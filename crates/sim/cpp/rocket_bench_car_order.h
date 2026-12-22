// Force-included into every C++ unit through .cargo/config.toml.
//
// RocketSim keeps cars in a std::unordered_set<Car*> and iterates it every physics tick. The
// default hash is the heap address, so ASLR reorders cars on each launch, and with it the outcome
// whenever one car's update can see another's (stacked cars, two cars on one boost pad). Hashing
// the car's id instead makes the order, and therefore the match, a function of the inputs.
//
// The operator is a template so `Car` only has to be complete where the hash is actually used.
#pragma once
#ifdef __cplusplus
#include <cstddef>
#include <functional>

namespace RocketSim {
class Car;
}

template <>
struct std::hash<RocketSim::Car*> {
	template <class T>
	std::size_t operator()(T* car) const noexcept {
		return static_cast<std::size_t>(car->id);
	}
};
#endif

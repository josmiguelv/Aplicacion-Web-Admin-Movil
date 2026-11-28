import test from 'node:test'
import assert from 'node:assert/strict'
import {validateRequiredProductFields} from './product-required-fields.mjs'

const valid={name:'Pollo entero',category:'Pollos',pricePen:39.90,active:true,imageUrl:''}
test('create and edit require nonblank product name, category and positive finite price',()=>{
 for(const key of ['name','category','pricePen']){
  const x={...valid};delete x[key]
  assert.throws(()=>validateRequiredProductFields(x),{code:400},key)
 }
 for(const patch of [{name:''},{name:'   '},{category:''},{category:'   '},{pricePen:0},{pricePen:-0.01},{pricePen:-15},{pricePen:NaN},{pricePen:Infinity},{pricePen:null},{pricePen:'2.99'}]){
  assert.throws(()=>validateRequiredProductFields({...valid,...patch}),{code:400},JSON.stringify(patch))
 }
})
test('accepts a positive price and available or unavailable products without photograph',()=>{
 for(const active of [true,false]){
  assert.equal(validateRequiredProductFields({...valid,active,imageUrl:''}),true)
  assert.equal(validateRequiredProductFields({...valid,active,imageUrl:undefined,pricePen:0.01}),true)
 }
})
test('requires explicit boolean availability without forcing product active',()=>{
 assert.throws(()=>validateRequiredProductFields({...valid,active:undefined}),{code:400})
 assert.throws(()=>validateRequiredProductFields({...valid,active:'false'}),{code:400})
})
